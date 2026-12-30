"""Regression tests for alerts eager-loading and planner weight separation."""

from __future__ import annotations

from datetime import UTC, datetime
from unittest.mock import patch

import pytest
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession

from nexafreight.enums import AlertSeverity, AlertStatus, DisruptionType
from nexafreight.models import Alert, Disruption
from nexafreight.services.planner import (
    ItineraryResult,
    _load_weights,
    _normalize_weights,
    _score_candidates,
)


async def test_list_alerts_eager_loads_disruption_without_n_plus_one(
    client,
    db_session: AsyncSession,
    seed_admin_user,
    auth_headers_factory,
    make_shipment,
) -> None:
    """GET /api/alerts?status=OPEN must not emit one refresh query per alert row."""
    headers = auth_headers_factory(seed_admin_user)
    now = datetime.now(UTC)

    for i in range(6):
        s = await make_shipment(status="DELAYED")
        d = Disruption(
            shipment_id=s.id,
            disruption_type=DisruptionType.PORT_CONGESTION,
            status="ACTIVE",
            description=f"Congestion #{i}",
            detected_at=now,
        )
        db_session.add(d)
        await db_session.flush()
        db_session.add(
            Alert(
                shipment_id=s.id,
                disruption_id=d.id,
                severity=AlertSeverity.HIGH,
                status=AlertStatus.OPEN,
                financial_exposure=1000.0 + i,
                created_at=now,
            )
        )
    await db_session.commit()

    sync_engine = db_session.bind.sync_engine if hasattr(db_session.bind, "sync_engine") else db_session.bind
    statements: list[str] = []

    def _capture(_conn, _cursor, statement, _params, _ctx, _executemany):
        statements.append(statement)

    event.listen(sync_engine, "before_cursor_execute", _capture)
    try:
        res = await client.get("/api/alerts?status=OPEN&limit=50", headers=headers)
    finally:
        event.remove(sync_engine, "before_cursor_execute", _capture)

    assert res.status_code == 200, res.text
    body = res.json()
    assert len(body["alerts"]) == 6
    assert all(a["disruption_type"] == "PORT_CONGESTION" for a in body["alerts"])

    # Expect bounded query count (1 alerts SELECT + 1 selectinload disruptions SELECT
    # + 2 aggregate COUNT/SUM SELECTs + 1 auth user SELECT <= 6 total; N+1 would be 10+).
    disruption_selects = [s for s in statements if "FROM disruptions" in s]
    assert len(disruption_selects) == 1, f"Expected 1 eager disruption query, got {len(disruption_selects)}"


def test_load_weights_distinct_defaults_and_normalized() -> None:
    """CRITICAL, STANDARD, ECONOMY, GREEN defaults must be distinct and sum to 1.0."""
    with patch("nexafreight.services.planner.params.get_float", side_effect=lambda _k, d=None: d):
        crit = _load_weights("CRITICAL")
        std = _load_weights("STANDARD")
        econ = _load_weights("ECONOMY")
        green = _load_weights("GREEN")

    for profile in (crit, std, econ, green):
        assert sum(profile.values()) == pytest.approx(1.0)
    assert crit["time"] > std["time"] > econ["time"]
    assert econ["cost"] > std["cost"] > crit["cost"]
    assert green["co2"] > std["co2"]


def test_score_candidates_separates_urgency_profiles() -> None:
    """Distinct profiles must rank conflicting itineraries differently and separate scores."""
    def _make_itins():
        return [
            ItineraryResult(legs=[], total_cost_usd=100.0, total_time_h=120.0, total_co2_kg=50.0, risk_index=0.10, reliability_score=0.90),
            ItineraryResult(legs=[], total_cost_usd=900.0, total_time_h=12.0, total_co2_kg=800.0, risk_index=0.02, reliability_score=0.98),
            ItineraryResult(legs=[], total_cost_usd=450.0, total_time_h=55.0, total_co2_kg=380.0, risk_index=0.08, reliability_score=0.92),
        ]

    with patch("nexafreight.services.planner.params.get_float", side_effect=lambda _k, d=None: d):
        crit_ranked = _score_candidates(_make_itins(), _load_weights("CRITICAL"))
        econ_ranked = _score_candidates(_make_itins(), _load_weights("ECONOMY"))
        green_ranked = _score_candidates(_make_itins(), _load_weights("GREEN"))

    assert crit_ranked[0].total_time_h == 12.0
    assert econ_ranked[0].total_cost_usd == 100.0
    assert green_ranked[0].total_co2_kg == 50.0
    assert crit_ranked[0].score != pytest.approx(econ_ranked[0].score, abs=1e-3)


def test_normalize_weights_rejects_invalid_values() -> None:
    """Negative, zero-sum, or non-finite weights must raise ValueError."""
    with pytest.raises(ValueError):
        _normalize_weights({"cost": -1.0, "time": 2.0})
    with pytest.raises(ValueError):
        _normalize_weights({"cost": 0.0, "time": 0.0, "reliability": 0.0, "co2": 0.0, "risk": 0.0})
    with pytest.raises(ValueError):
        _normalize_weights({"cost": float("nan"), "time": 1.0})


def test_fx_single_source_and_co2_basis_constants() -> None:
    """FX fallback and CO2 TTW basis must resolve from core.constants everywhere."""
    from nexafreight.core.constants import CO2_EMISSION_BASIS, DEFAULT_USD_INR, GLEC_CO2_G_PER_TONNE_KM
    from nexafreight.core.params import FALLBACK_DEFAULTS
    from nexafreight.services.financial_engine import CO2_BASIS, DEMURRAGE_DAILY_RATE, FREIGHT_RATE_PER_T_KM

    assert DEFAULT_USD_INR == 95.8
    assert FALLBACK_DEFAULTS["fx.usd_inr"] == DEFAULT_USD_INR
    assert DEMURRAGE_DAILY_RATE == pytest.approx(5500.0 / DEFAULT_USD_INR)
    assert CO2_EMISSION_BASIS == "TTW"
    assert CO2_BASIS == "TTW"
    assert GLEC_CO2_G_PER_TONNE_KM["ROAD"] == 62.0
    assert FREIGHT_RATE_PER_T_KM["AIR"] == 0.9


def test_freight_cost_derivation_is_linear_and_finite() -> None:
    """Canonical freight cost scales linearly with distance and weight."""
    from nexafreight.services.financial_engine import FREIGHT_RATE_PER_T_KM, calculate_freight_cost

    sea = calculate_freight_cost(1000.0, 14.0, "SEA")
    air = calculate_freight_cost(1000.0, 14.0, "AIR")
    road = calculate_freight_cost(1000.0, 14.0, "ROAD")
    rail = calculate_freight_cost(1000.0, 14.0, "RAIL")

    assert sea == pytest.approx(FREIGHT_RATE_PER_T_KM["SEA"] * 14_000.0)
    assert rail == pytest.approx(FREIGHT_RATE_PER_T_KM["RAIL"] * 14_000.0)
    assert road == pytest.approx(FREIGHT_RATE_PER_T_KM["ROAD"] * 14_000.0)
    assert air == pytest.approx(FREIGHT_RATE_PER_T_KM["AIR"] * 14_000.0)
    assert sea < rail < road < air


@pytest.mark.parametrize("bad_val", [float("nan"), float("inf"), float("-inf")])
def test_financial_engine_rejects_non_finite_inputs(bad_val: float) -> None:
    """Canonical financial calculations must reject NaN/Inf rather than coerce silently."""
    from nexafreight.services.financial_engine import (
        calculate_carbon_cost,
        calculate_co2_cost,
        calculate_co2_kg,
        calculate_demurrage,
        calculate_freight_cost,
        calculate_sla_penalty,
        calculate_sla_penalty_weekly,
    )

    with pytest.raises(ValueError):
        calculate_freight_cost(bad_val, 14.0, "SEA")
    with pytest.raises(ValueError):
        calculate_co2_kg(100.0, bad_val, "ROAD")
    with pytest.raises(ValueError):
        calculate_co2_cost(bad_val)
    with pytest.raises(ValueError):
        calculate_carbon_cost(10.0, cost_per_kg=bad_val)
    with pytest.raises(ValueError):
        calculate_sla_penalty(bad_val, 0.05, 2)
    with pytest.raises(ValueError):
        calculate_sla_penalty_weekly(1000.0, bad_val, 7)
    with pytest.raises(ValueError):
        calculate_demurrage(10, 4, bad_val)


def test_window_stats_rejects_non_finite_aggregates() -> None:
    """window_stats must raise ValueError instead of rounding NaN/Inf into JSON."""
    from nexafreight.api.routes.analytics import ShipmentFinancialAggregate, window_stats

    now = datetime.now(UTC)
    bad = ShipmentFinancialAggregate(
        shipment_id="bad-1",
        mode="SEA",
        status="IN_TRANSIT",
        revenue_usd=1000.0,
        shipping_cost_usd=100.0,
        decided=False,
        realized_cost_usd=0.0,
        pending_sla_est_usd=float("nan"),
        pending_demurrage_est_usd=0.0,
        deadlines=[now],
    )
    with pytest.raises(ValueError, match="Non-finite"):
        window_stats([bad], now=now, window_days=30.0)


async def test_sla_checker_eager_loads_without_n_plus_one(
    db_session: AsyncSession,
    make_shipment,
    make_order,
    make_leg,
    caplog,
) -> None:
    """check_all_in_transit must selectinload all accessed relations without MissingGreenlet or N+1."""
    from datetime import timedelta

    from nexafreight.services.sla_checker import check_all_in_transit

    now = datetime.now(UTC)
    for i in range(5):
        s = await make_shipment(status="IN_TRANSIT")
        await make_leg(
            shipment_id=s.id,
            planned_departure=now - timedelta(days=2),
            planned_arrival=now + timedelta(days=2),
        )
        await make_order(
            order_number=f"ORD-SLA-EAGER-{i}",
            shipment=s,
            sla_deadline=now + timedelta(days=6),
        )
    await db_session.commit()

    sync_engine = db_session.bind.sync_engine if hasattr(db_session.bind, "sync_engine") else db_session.bind
    statements: list[str] = []

    def _capture(_conn, _cursor, statement, _params, _ctx, _executemany):
        statements.append(statement)

    event.listen(sync_engine, "before_cursor_execute", _capture)
    try:
        summary = await check_all_in_transit(db_session, now=now)
    finally:
        event.remove(sync_engine, "before_cursor_execute", _capture)

    assert summary["orders_checked"] == 5
    assert not any("MissingGreenlet" in r.message for r in caplog.records)
    legs_selects = [s for s in statements if "FROM legs" in s]
    orders_selects = [s for s in statements if "FROM orders" in s]
    alerts_selects = [s for s in statements if "FROM alerts" in s]
    assert len(legs_selects) == 1, f"Expected 1 eager legs SELECT, got {len(legs_selects)}"
    assert len(orders_selects) == 1, f"Expected 1 eager orders SELECT, got {len(orders_selects)}"
    assert len(alerts_selects) == 1, f"Expected 1 eager alerts SELECT, got {len(alerts_selects)}"
