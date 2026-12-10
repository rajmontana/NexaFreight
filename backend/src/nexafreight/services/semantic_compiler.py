"""Governed semantic registry loader and deterministic SQL query compiler."""

from __future__ import annotations

from collections import deque
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, Field, model_validator

DEFAULT_SEMANTIC_PATH = (
    Path(__file__).resolve().parents[3] / "semantic" / "nexafreight_semantic.yaml"
)


class EntityDef(BaseModel):
    """Approved database entity and its allowlisted columns."""

    table: str
    description: str = ""
    columns: list[str]


class JoinDef(BaseModel):
    """Approved join edge between two semantic entities."""

    left_entity: str
    right_entity: str
    left_col: str
    right_col: str
    relationship: str = "many_to_one"


class MetricDef(BaseModel):
    """Approved KPI metric expression anchored to a primary entity."""

    entity: str
    expression: str
    description: str = ""


class DefaultFilterDef(BaseModel):
    """Default predicate applied to an entity unless bypassed."""

    column: str
    op: Literal["=", "!="] = "!="
    value: str


class SemanticRegistry(BaseModel):
    """Parsed semantic layer registry."""

    version: str = "1.0"
    name: str
    description: str = ""
    forbidden_tables: set[str] = Field(default_factory=set)
    forbidden_columns: set[str] = Field(default_factory=set)
    default_active_filters: dict[str, DefaultFilterDef] = Field(default_factory=dict)
    entities: dict[str, EntityDef]
    joins: list[JoinDef] = Field(default_factory=list)
    fanout_conflicts: list[tuple[str, str]] = Field(default_factory=list)
    metrics: dict[str, MetricDef] = Field(default_factory=dict)

    @property
    def allowed_tables(self) -> dict[str, set[str]]:
        """Map lowercase table name -> set of lowercase allowed column names."""
        return {
            ent.table.lower(): {c.lower() for c in ent.columns}
            for ent in self.entities.values()
        }


class FilterSpec(BaseModel):
    """Parameterized filter predicate on an approved semantic field."""

    field: str
    op: Literal["=", "!=", ">", ">=", "<", "<=", "in", "contains"]
    value: str | int | float | bool | list[str | int | float]

    @model_validator(mode="after")
    def _validate_op_value(self) -> FilterSpec:
        if self.op == "in":
            if not isinstance(self.value, list) or len(self.value) == 0:
                raise ValueError("Filter with op='in' requires a non-empty list value")
        elif self.op == "contains":
            if not isinstance(self.value, str) or not self.value.strip():
                raise ValueError("Filter with op='contains' requires a non-empty string value")
        elif isinstance(self.value, list):
            raise ValueError(f"Filter with op='{self.op}' requires a scalar value")
        return self


class SemanticQuerySpec(BaseModel):
    """Structured query specification compiled to parameterized read-only SQL."""

    entity: str
    metrics: list[str] = Field(default_factory=list)
    dimensions: list[str] = Field(default_factory=list)
    filters: list[FilterSpec] = Field(default_factory=list)
    include_historical: bool = False
    order_by: str | None = None
    order_dir: Literal["asc", "desc"] = "desc"
    limit: int = Field(default=50, ge=1, le=200)


def load_semantic_registry(path: str | Path | None = None) -> SemanticRegistry:
    """Load and validate the YAML semantic registry."""
    target = Path(path) if path is not None else DEFAULT_SEMANTIC_PATH
    if not target.exists():
        raise FileNotFoundError(f"Semantic registry not found: {target}")
    raw = yaml.safe_load(target.read_text(encoding="utf-8"))
    registry = SemanticRegistry.model_validate(raw)

    # Defense-in-depth: ensure forbidden tables/columns never appear in entities.
    forbidden_t = {t.lower() for t in registry.forbidden_tables}
    forbidden_c = {c.lower() for c in registry.forbidden_columns}
    for ent_name, ent in registry.entities.items():
        if ent.table.lower() in forbidden_t or ent_name.lower() in forbidden_t:
            raise ValueError(f"Forbidden table '{ent.table}' declared in semantic registry")
        bad_cols = {c.lower() for c in ent.columns} & forbidden_c
        if bad_cols:
            raise ValueError(
                f"Forbidden columns {sorted(bad_cols)} declared on entity '{ent_name}'"
            )
    return registry


def _resolve_field(
    field: str, default_entity: str, registry: SemanticRegistry
) -> tuple[str, str]:
    """Resolve 'entity.column' or 'column' against the semantic registry."""
    if "." in field:
        parts = field.split(".", 1)
        ent_name, col_name = parts[0].strip(), parts[1].strip()
    else:
        ent_name, col_name = default_entity, field.strip()

    if ent_name.lower() in {t.lower() for t in registry.forbidden_tables}:
        raise ValueError(f"Forbidden entity/table referenced: '{ent_name}'")
    if col_name.lower() in {c.lower() for c in registry.forbidden_columns}:
        raise ValueError(f"Forbidden column referenced: '{col_name}'")

    ent = registry.entities.get(ent_name)
    if ent is None:
        raise ValueError(f"Unknown semantic entity: '{ent_name}'")
    if col_name not in ent.columns:
        raise ValueError(f"Unknown column '{col_name}' on entity '{ent_name}'")
    return ent_name, col_name


def _find_join_path(
    root: str, target: str, registry: SemanticRegistry
) -> list[tuple[str, str, str]]:
    """BFS over declared joins to return [(next_ent, on_left, on_right), ...]."""
    if root == target:
        return []
    adj: dict[str, list[tuple[str, str, str]]] = {}
    for j in registry.joins:
        left_ref = f"{registry.entities[j.left_entity].table}.{j.left_col}"
        right_ref = f"{registry.entities[j.right_entity].table}.{j.right_col}"
        adj.setdefault(j.left_entity, []).append((j.right_entity, left_ref, right_ref))
        adj.setdefault(j.right_entity, []).append((j.left_entity, right_ref, left_ref))

    queue: deque[tuple[str, list[tuple[str, str, str]]]] = deque([(root, [])])
    visited = {root}
    while queue:
        curr, path = queue.popleft()
        for nxt, l_ref, r_ref in adj.get(curr, []):
            if nxt in visited:
                continue
            new_path = [*path, (nxt, l_ref, r_ref)]
            if nxt == target:
                return new_path
            visited.add(nxt)
            queue.append((nxt, new_path))
    raise ValueError(f"No approved join path from '{root}' to '{target}'")


def compile_semantic_query(
    spec: SemanticQuerySpec,
    dialect: Literal["postgres", "sqlite"] = "postgres",
    registry: SemanticRegistry | None = None,
) -> tuple[str, dict[str, Any]]:
    """Compile a validated SemanticQuerySpec into parameterized read-only SQL."""
    _ = dialect  # Reserved for dialect-specific formatting; standard ANSI SQL fits both.
    reg = registry or load_semantic_registry()

    if spec.entity.lower() in {t.lower() for t in reg.forbidden_tables}:
        raise ValueError(f"Forbidden entity: '{spec.entity}'")
    if spec.entity not in reg.entities:
        raise ValueError(f"Unknown entity: '{spec.entity}'")
    if not spec.metrics and not spec.dimensions:
        raise ValueError("SemanticQuerySpec must request at least one metric or dimension")

    referenced_entities: set[str] = {spec.entity}

    # Validate metrics
    select_metrics: list[tuple[str, str]] = []
    for m_name in spec.metrics:
        m_def = reg.metrics.get(m_name)
        if m_def is None:
            raise ValueError(f"Unknown metric: '{m_name}'")
        referenced_entities.add(m_def.entity)
        select_metrics.append((m_name, m_def.expression))

    # Validate dimensions
    select_dims: list[tuple[str, str, str]] = []
    used_aliases: set[str] = {m for m, _ in select_metrics}
    for raw_dim in spec.dimensions:
        ent_name, col_name = _resolve_field(raw_dim, spec.entity, reg)
        referenced_entities.add(ent_name)
        table_name = reg.entities[ent_name].table
        expr = f"{table_name}.{col_name}"
        alias = col_name if "." not in raw_dim and col_name not in used_aliases else f"{ent_name}_{col_name}"
        if alias in used_aliases:
            alias = f"{ent_name}_{col_name}"
        used_aliases.add(alias)
        select_dims.append((raw_dim, expr, alias))

    # Validate filters
    resolved_filters: list[tuple[str, str, FilterSpec]] = []
    for flt in spec.filters:
        ent_name, col_name = _resolve_field(flt.field, spec.entity, reg)
        referenced_entities.add(ent_name)
        table_name = reg.entities[ent_name].table
        resolved_filters.append((table_name, col_name, flt))

    # Prevent M:N fan-out joins across unrelated child entities
    for left_bad, right_bad in reg.fanout_conflicts:
        if left_bad in referenced_entities and right_bad in referenced_entities:
            raise ValueError(
                f"Unsafe fan-out join rejected: cannot combine '{left_bad}' and '{right_bad}' in one flat query"
            )

    # Plan deterministic joins from spec.entity
    joined_order: list[str] = [spec.entity]
    join_clauses: list[str] = []
    for target_ent in sorted(referenced_entities):
        if target_ent in joined_order:
            continue
        path = _find_join_path(spec.entity, target_ent, reg)
        for next_ent, l_ref, r_ref in path:
            if next_ent not in joined_order:
                joined_order.append(next_ent)
                next_table = reg.entities[next_ent].table
                join_clauses.append(f"INNER JOIN {next_table} ON {l_ref} = {r_ref}")

    # Build SELECT
    select_parts = [f"{expr} AS {alias}" for _, expr, alias in select_dims]
    select_parts.extend(f"{expr} AS {m_name}" for m_name, expr in select_metrics)

    # Build WHERE with bound parameters
    where_clauses: list[str] = []
    params: dict[str, Any] = {}
    p_idx = 0

    if not spec.include_historical:
        for ent_name in joined_order:
            flt_def = reg.default_active_filters.get(ent_name)
            if flt_def is not None:
                tbl = reg.entities[ent_name].table
                p_name = f"p{p_idx}"
                p_idx += 1
                where_clauses.append(f"{tbl}.{flt_def.column} {flt_def.op} :{p_name}")
                params[p_name] = flt_def.value

    for tbl, col_name, flt in resolved_filters:
        if flt.op == "in":
            assert isinstance(flt.value, list)
            placeholders: list[str] = []
            for item in flt.value:
                p_name = f"p{p_idx}"
                p_idx += 1
                placeholders.append(f":{p_name}")
                params[p_name] = item
            where_clauses.append(f"{tbl}.{col_name} IN ({', '.join(placeholders)})")
        elif flt.op == "contains":
            p_name = f"p{p_idx}"
            p_idx += 1
            where_clauses.append(f"LOWER({tbl}.{col_name}) LIKE :{p_name}")
            params[p_name] = f"%{str(flt.value).strip().lower()}%"
        else:
            p_name = f"p{p_idx}"
            p_idx += 1
            where_clauses.append(f"{tbl}.{col_name} {flt.op} :{p_name}")
            params[p_name] = flt.value

    base_table = reg.entities[spec.entity].table
    sql_lines = [f"SELECT {', '.join(select_parts)}", f"FROM {base_table}"]
    sql_lines.extend(join_clauses)
    if where_clauses:
        sql_lines.append(f"WHERE {' AND '.join(where_clauses)}")
    if select_metrics and select_dims:
        group_exprs = [expr for _, expr, _ in select_dims]
        sql_lines.append(f"GROUP BY {', '.join(group_exprs)}")

    # Resolve ORDER BY
    order_expr: str | None = None
    if spec.order_by is not None:
        if spec.order_by in {m for m, _ in select_metrics}:
            order_expr = spec.order_by
        else:
            for raw_dim, _expr, alias in select_dims:
                if spec.order_by in (raw_dim, alias):
                    order_expr = alias
                    break
            if order_expr is None:
                ent_name, col_name = _resolve_field(spec.order_by, spec.entity, reg)
                if ent_name not in joined_order:
                    raise ValueError(
                        f"order_by entity '{ent_name}' is not part of the query"
                    )
                order_expr = f"{reg.entities[ent_name].table}.{col_name}"
    elif select_metrics:
        order_expr = select_metrics[0][0]
    elif select_dims:
        order_expr = select_dims[0][2]

    if order_expr is not None:
        sql_lines.append(f"ORDER BY {order_expr} {spec.order_dir.upper()}")

    sql_lines.append(f"LIMIT {int(spec.limit)}")
    return "\n".join(sql_lines), params
