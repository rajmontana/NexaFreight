"""Read-only database executor for AST-validated semantic SQL queries."""

from __future__ import annotations

import math
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from nexafreight.services.semantic_compiler import SemanticRegistry
from nexafreight.services.sql_guard import validate_sql_ast


def _to_primitive(val: Any) -> Any:
    """Convert SQLAlchemy row values into finite Python primitives."""
    if val is None or isinstance(val, (bool, int, str)):
        return val
    if isinstance(val, Decimal):
        val = float(val)
    if isinstance(val, float):
        if not math.isfinite(val):
            raise ValueError(f"Non-finite numeric value returned from query: {val!r}")
        return val
    if isinstance(val, (datetime, date)):
        return val.isoformat()
    return str(val)


async def execute_guarded_query(
    session: AsyncSession,
    sql: str,
    params: dict[str, Any],
    registry: SemanticRegistry,
    dialect: Literal["postgres", "sqlite"] = "postgres",
) -> list[dict[str, Any]]:
    """Re-validate SQL AST and execute under DB-level read-only and timeout bounds."""
    validated_sql = validate_sql_ast(sql, registry=registry, dialect=dialect)

    if dialect == "postgres":
        await session.execute(text("SET LOCAL TRANSACTION READ ONLY"))
        await session.execute(text("SET LOCAL statement_timeout = '3000ms'"))
        result = await session.execute(text(validated_sql), params)
        rows = result.mappings().all()
    elif dialect == "sqlite":
        await session.execute(text("PRAGMA query_only = ON"))
        try:
            result = await session.execute(text(validated_sql), params)
            rows = result.mappings().all()
        finally:
            await session.execute(text("PRAGMA query_only = OFF"))
    else:
        raise ValueError(f"Unsupported SQL dialect: {dialect}")

    return [
        {str(k): _to_primitive(v) for k, v in dict(row).items()}
        for row in rows
    ]
