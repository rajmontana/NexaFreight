"""Unit and security tests for the NexaFreight semantic layer, SQL guard, and executor."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from nexafreight.enums import (
    AlertSeverity,
    AlertStatus,
    CargoClass,
    DisruptionStatus,
    DisruptionType,
    LocationType,
    ShipmentStatus,
    TransportMode,
)
from nexafreight.models import Alert, Base, Disruption, Location, Order, Shipment
from nexafreight.services.semantic_compiler import (
    FilterSpec,
    SemanticQuerySpec,
    compile_semantic_query,
    load_semantic_registry,
)
from nexafreight.services.semantic_executor import execute_guarded_query
from nexafreight.services.sql_guard import SqlGuardViolation, validate_sql_ast


def test_semantic_registry_matches_sqlalchemy_metadata() -> None:
    """Every declared entity, column, and join must exist in Base.metadata; sensitive tables excluded."""
    registry = load_semantic_registry()

    assert "users" not in registry.entities
    assert "audit_logs" not in registry.entities
    assert "users" not in registry.allowed_tables
    assert "audit_logs" not in registry.allowed_tables
    for cols in registry.allowed_tables.values():
        assert "hashed_password" not in cols

    for ent_name, ent in registry.entities.items():
        assert ent.table in Base.metadata.tables, f"Missing table for entity {ent_name}"
        model_cols = {c.name for c in Base.metadata.tables[ent.table].columns}
        for col in ent.columns:
            assert col in model_cols, f"Column '{col}' missing on table '{ent.table}'"

    for j in registry.joins:
        assert j.left_entity in registry.entities
        assert j.right_entity in registry.entities
        left_tbl = registry.entities[j.left_entity].table
        right_tbl = registry.entities[j.right_entity].table
        assert j.left_col in {c.name for c in Base.metadata.tables[left_tbl].columns}
        assert j.right_col in {c.name for c in Base.metadata.tables[right_tbl].columns}


def test_compile_semantic_query_multi_metric_and_filters() -> None:
    """Compiler emits parameterized SELECT with GROUP BY, default active filter, and LIMIT."""
    registry = load_semantic_registry()
    spec = SemanticQuerySpec(
        entity="shipments",
        metrics=["active_shipments"],
        dimensions=["primary_transport_mode"],
        filters=[
            FilterSpec(field="status", op="in", value=["IN_TRANSIT", "DELAYED"]),
            FilterSpec(field="container_count", op=">=", value=2),
        ],
        include_historical=False,
        limit=25,
    )
    sql, params = compile_semantic_query(spec, dialect="sqlite", registry=registry)

    assert "SELECT shipments.primary_transport_mode AS primary_transport_mode" in sql
    assert "COUNT(DISTINCT shipments.id) AS active_shipments" in sql
    assert "shipments.provenance != :p0" in sql
    assert "IN (:p1, :p2)" in sql
    assert "GROUP BY shipments.primary_transport_mode" in sql
    assert sql.endswith("LIMIT 25")
    assert params == {"p0": "HISTORICAL", "p1": "IN_TRANSIT", "p2": "DELAYED", "p3": 2}
    # Compiled SQL must pass the AST guard cleanly.
    validate_sql_ast(sql, registry=registry, dialect="sqlite")


def test_compile_semantic_query_include_historical_toggle() -> None:
    """include_historical=True omits the provenance != HISTORICAL filter."""
    registry = load_semantic_registry()
    spec_active = SemanticQuerySpec(
        entity="shipments",
        metrics=["active_shipments"],
        include_historical=False,
    )
    sql_active, params_active = compile_semantic_query(spec_active, registry=registry)
    assert "provenance !=" in sql_active
    assert "HISTORICAL" in params_active.values()

    spec_all = SemanticQuerySpec(
        entity="shipments",
        metrics=["active_shipments"],
        include_historical=True,
    )
    sql_all, params_all = compile_semantic_query(spec_all, registry=registry)
    assert "provenance !=" not in sql_all
    assert params_all == {}


def test_compile_semantic_query_rejects_fanout_and_unknowns() -> None:
    """Compiler rejects M:N fan-out joins (orders + legs) and unknown/forbidden identifiers."""
    registry = load_semantic_registry()

    fanout_spec = SemanticQuerySpec(
        entity="shipments",
        metrics=["total_revenue_usd", "total_co2_kg"],
    )
    with pytest.raises(ValueError, match="fan-out"):
        compile_semantic_query(fanout_spec, registry=registry)

    with pytest.raises(ValueError, match="Forbidden|Unknown"):
        compile_semantic_query(
            SemanticQuerySpec(entity="users", metrics=["active_shipments"]),
            registry=registry,
        )

    with pytest.raises(ValueError, match="Unknown metric"):
        compile_semantic_query(
            SemanticQuerySpec(entity="shipments", metrics=["nonexistent_kpi"]),
            registry=registry,
        )


@pytest.mark.parametrize(
    "bad_sql",
    [
        "DROP TABLE shipments",
        "UPDATE shipments SET status = 'DELAYED' WHERE id = '1'",
        "DELETE FROM shipments WHERE id = '1'",
        "SELECT * FROM users LIMIT 10",
        "SELECT * FROM audit_logs LIMIT 10",
        "SELECT id FROM pg_catalog.pg_class LIMIT 10",
        "SELECT name FROM sqlite_master LIMIT 10",
        "SELECT pg_sleep(5) FROM shipments LIMIT 1",
        "SELECT id FROM shipments UNION SELECT id FROM users LIMIT 10",
        "SELECT id FROM shipments LIMIT 1; DROP TABLE shipments",
        "SELECT id FROM shipments",
        "SELECT id FROM shipments LIMIT 5000",
        "SELECT * FROM shipments LIMIT 10",
    ],
)
def test_sql_guard_blocks_unsafe_queries(bad_sql: str) -> None:
    """AST gatekeeper rejects mutations, forbidden tables, functions, unions, multi-statements, and bad limits."""
    registry = load_semantic_registry()
    with pytest.raises(SqlGuardViolation):
        validate_sql_ast(bad_sql, registry=registry, dialect="postgres")


@pytest.mark.asyncio
async def test_execute_guarded_query_sqlite_execution_and_guard(
    db_session: AsyncSession,
) -> None:
    """Executor runs compiled queries on SQLite with active-world filtering and blocks mutations."""
    origin = Location(
        locode="INMUN",
        name="Mundra",
        country_code="IN",
        location_type=LocationType.PORT.value,
        latitude=22.74,
        longitude=69.70,
    )
    dest = Location(
        locode="NLRTM",
        name="Rotterdam",
        country_code="NL",
        location_type=LocationType.PORT.value,
        latitude=51.92,
        longitude=4.48,
    )
    db_session.add_all([origin, dest])
    await db_session.flush()

    now = datetime.now(UTC)
    s_active = Shipment(
        id="SHP-SEM-1",
        origin_id=origin.id,
        destination_id=dest.id,
        primary_transport_mode=TransportMode.SEA.value,
        cargo_class=CargoClass.STANDARD.value,
        container_count=4,
        status=ShipmentStatus.IN_TRANSIT.value,
        route_version=1,
        planned_departure=now,
        strictest_sla_deadline=now + timedelta(days=10),
        provenance="SIMULATED",
    )
    s_hist = Shipment(
        id="SHP-SEM-HIST",
        origin_id=origin.id,
        destination_id=dest.id,
        primary_transport_mode=TransportMode.SEA.value,
        cargo_class=CargoClass.STANDARD.value,
        container_count=2,
        status=ShipmentStatus.DELIVERED.value,
        route_version=1,
        planned_departure=now - timedelta(days=30),
        strictest_sla_deadline=now - timedelta(days=20),
        provenance="HISTORICAL",
    )
    db_session.add_all([s_active, s_hist])
    await db_session.flush()

    order = Order(
        order_number="ORD-SEM-1",
        shipment_id=s_active.id,
        order_date=now,
        sla_deadline=now + timedelta(days=10),
        revenue=12500.0,
        shipping_cost=3000.0,
        sla_status="ON_TRACK",
        shipping_mode=TransportMode.SEA.value,
        cargo_class=CargoClass.STANDARD.value,
    )
    disruption = Disruption(
        id="DIS-SEM-1",
        shipment_id=s_active.id,
        disruption_type=DisruptionType.PORT_CONGESTION.value,
        status=DisruptionStatus.ACTIVE.value,
        description="Test congestion",
        detected_at=now,
    )
    db_session.add_all([order, disruption])
    await db_session.flush()

    alert = Alert(
        id="ALT-SEM-1",
        disruption_id=disruption.id,
        shipment_id=s_active.id,
        severity=AlertSeverity.HIGH.value,
        status=AlertStatus.OPEN.value,
        financial_exposure=4200.0,
    )
    db_session.add(alert)
    await db_session.commit()

    registry = load_semantic_registry()

    # 1. Active shipments only (excludes HISTORICAL)
    sql, params = compile_semantic_query(
        SemanticQuerySpec(
            entity="shipments",
            metrics=["active_shipments"],
            dimensions=["primary_transport_mode"],
            include_historical=False,
        ),
        dialect="sqlite",
        registry=registry,
    )
    rows = await execute_guarded_query(
        db_session, sql=sql, params=params, registry=registry, dialect="sqlite"
    )
    assert rows == [{"primary_transport_mode": "SEA", "active_shipments": 1}]

    # 2. Include historical shipments
    sql_all, params_all = compile_semantic_query(
        SemanticQuerySpec(
            entity="shipments",
            metrics=["active_shipments"],
            dimensions=["primary_transport_mode"],
            include_historical=True,
        ),
        dialect="sqlite",
        registry=registry,
    )
    rows_all = await execute_guarded_query(
        db_session, sql=sql_all, params=params_all, registry=registry, dialect="sqlite"
    )
    assert rows_all == [{"primary_transport_mode": "SEA", "active_shipments": 2}]

    # 3. Alert exposure joined to shipments
    sql_exp, params_exp = compile_semantic_query(
        SemanticQuerySpec(
            entity="alerts",
            metrics=["total_exposure_usd"],
            dimensions=["shipments.status"],
        ),
        dialect="sqlite",
        registry=registry,
    )
    rows_exp = await execute_guarded_query(
        db_session, sql=sql_exp, params=params_exp, registry=registry, dialect="sqlite"
    )
    assert rows_exp == [{"shipments_status": "IN_TRANSIT", "total_exposure_usd": 4200.0}]

    # 4. Executor blocks mutation SQL before execution
    with pytest.raises(SqlGuardViolation):
        await execute_guarded_query(
            db_session,
            sql="DELETE FROM shipments",
            params={},
            registry=registry,
            dialect="sqlite",
        )
