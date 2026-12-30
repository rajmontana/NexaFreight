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
