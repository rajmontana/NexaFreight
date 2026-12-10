"""AST-level SQL security gatekeeper powered by sqlglot."""

from __future__ import annotations

from typing import Literal

import sqlglot
from sqlglot import exp
from sqlglot.errors import ParseError

from nexafreight.services.semantic_compiler import SemanticRegistry

ALLOWED_FUNCTIONS: frozenset[str] = frozenset(
    {
        "COUNT",
        "SUM",
        "AVG",
        "MIN",
        "MAX",
        "COALESCE",
        "ROUND",
        "CAST",
        "CASE",
        "LOWER",
        "DATE_TRUNC",
        "STRFTIME",
    }
)

FORBIDDEN_NODE_TYPES: tuple[type[exp.Expression], ...] = (
    exp.Drop,
    exp.Delete,
    exp.Update,
    exp.Insert,
    exp.Alter,
    exp.Command,
    exp.Create,
    exp.Union,
)


class SqlGuardViolation(ValueError):
    """Raised when a SQL statement violates AST security or allowlist rules."""


def _collect_select_aliases(stmt: exp.Select) -> set[str]:
    """Collect explicit output column aliases defined in SELECT."""
    aliases: set[str] = set()
    for expr in stmt.expressions:
        if isinstance(expr, exp.Alias):
            aliases.add(expr.alias.lower())
    return aliases


def validate_sql_ast(
    sql: str,
    registry: SemanticRegistry,
    dialect: Literal["postgres", "sqlite"] = "postgres",
    max_limit: int = 200,
) -> str:
    """Parse and strictly validate a read-only SELECT AST against the semantic registry."""
    if not isinstance(sql, str) or not sql.strip():
        raise SqlGuardViolation("Empty SQL statement is not allowed")

    try:
        statements = sqlglot.parse(sql, read=dialect)
    except ParseError as exc:
        raise SqlGuardViolation(f"SQL parse error: {exc}") from exc

    if len(statements) != 1 or statements[0] is None:
        raise SqlGuardViolation(
            f"Expected exactly 1 SQL statement, got {len(statements)}"
        )

    stmt = statements[0]
    if type(stmt) is not exp.Select:
        raise SqlGuardViolation(
            f"Only SELECT statements are allowed, got {type(stmt).__name__}"
        )

    # Reject forbidden statement/set-operation nodes anywhere in the AST.
    for node in stmt.walk():
        if isinstance(node, FORBIDDEN_NODE_TYPES):
            raise SqlGuardViolation(
                f"Forbidden SQL AST node detected: {type(node).__name__}"
            )
        if isinstance(node, exp.Anonymous):
            raise SqlGuardViolation(
                f"Unapproved or custom SQL function rejected: {node.name}"
            )
        if isinstance(node, exp.Star):
            raise SqlGuardViolation("Wildcard '*' selection is not allowed")

    allowed_tables = registry.allowed_tables
    forbidden_tables = {t.lower() for t in registry.forbidden_tables}
    forbidden_columns = {c.lower() for c in registry.forbidden_columns}

    # Validate all referenced tables and build alias -> canonical table map.
    alias_to_table: dict[str, str] = {}
    referenced_tables: set[str] = set()
    for tbl in stmt.find_all(exp.Table):
        if tbl.db or tbl.catalog:
            raise SqlGuardViolation(
                f"Cross-schema or catalog table reference forbidden: '{tbl.sql()}'"
            )
        tbl_name = tbl.name.lower()
        if not tbl_name or tbl_name in forbidden_tables or tbl_name not in allowed_tables:
            raise SqlGuardViolation(f"Table '{tbl.name}' is not in the semantic allowlist")
        referenced_tables.add(tbl_name)
        alias = (tbl.alias or tbl_name).lower()
        alias_to_table[alias] = tbl_name
        alias_to_table[tbl_name] = tbl_name

    if not referenced_tables:
        raise SqlGuardViolation("SELECT query must reference at least one allowlisted table")

    select_aliases = _collect_select_aliases(stmt)

    # Validate all referenced columns.
    for col in stmt.find_all(exp.Column):
        col_name = col.name.lower()
        if col_name in forbidden_columns:
            raise SqlGuardViolation(f"Column '{col.name}' is forbidden")

        if col.table:
            tbl_ref = col.table.lower()
            canonical_tbl = alias_to_table.get(tbl_ref)
            if canonical_tbl is None:
                raise SqlGuardViolation(
                    f"Unknown table/alias '{col.table}' on column '{col.name}'"
                )
            if col_name not in allowed_tables[canonical_tbl]:
                raise SqlGuardViolation(
                    f"Column '{col.name}' is not allowlisted on table '{canonical_tbl}'"
                )
        else:
            # Allow unqualified column only if it is a SELECT alias (e.g. in ORDER BY)
            # or exists in at least one referenced allowlisted table.
            in_select_alias = col_name in select_aliases
            in_any_table = any(col_name in allowed_tables[t] for t in referenced_tables)
            if not in_select_alias and not in_any_table:
                raise SqlGuardViolation(
                    f"Column '{col.name}' is not allowlisted on referenced tables"
                )

    # Validate all SQL functions against the explicit allowlist.
    for func in stmt.find_all(exp.Func):
        if isinstance(func, exp.Connector):
            continue
        if isinstance(func, exp.If) and isinstance(func.parent, exp.Case):
            continue
        func_name = func.sql_name().upper()
        if func_name not in ALLOWED_FUNCTIONS:
            raise SqlGuardViolation(f"SQL function '{func_name}' is not allowlisted")

    # Require explicit LIMIT with integer literal in [1, max_limit].
    limit_node = stmt.args.get("limit")
    if limit_node is None or not isinstance(limit_node, exp.Limit):
        raise SqlGuardViolation(f"Explicit LIMIT <= {max_limit} is required")

    limit_expr = limit_node.expression
    if (
        not isinstance(limit_expr, exp.Literal)
        or limit_expr.is_string
        or not limit_expr.name.isdigit()
    ):
        raise SqlGuardViolation("LIMIT must be a positive integer literal")

    limit_val = int(limit_expr.name)
    if limit_val < 1 or limit_val > max_limit:
        raise SqlGuardViolation(
            f"LIMIT {limit_val} out of allowed bounds [1, {max_limit}]"
        )

    return sql.strip()
