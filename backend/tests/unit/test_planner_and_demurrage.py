"""Regression tests for planner rationale currency and delivered demurrage caps."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

from nexafreight.enums import LegStatus, ShipmentStatus
from nexafreight.services.alert_engine import effective_dwell_days
from nexafreight.services.planner import ItineraryResult, LegKPI, _build_rationale


def _make_itinerary(cost_usd: float) -> ItineraryResult:
    dep = datetime(2026, 11, 1, 0, 0, tzinfo=UTC)
    arr = dep + timedelta(hours=89.9)
    return ItineraryResult(
        priority="STANDARD",
        rank=1,
        recommended=True,
        total_cost_usd=cost_usd,
        total_time_h=89.9,
        total_co2_kg=308.6,
        reliability_score=0.92,
        risk_index=0.08,
        legs=[
            LegKPI(
                mode="SEA",
                from_node_id=1,
                to_node_id=4,
                from_locode="USNYC",
                to_locode="NLRTM",
                edge_id=1,
                schedule_id=None,
                departure_at=dep,
                arrival_at=arr,
                cost_usd=cost_usd,
                transit_h=89.9,
                co2_kg=308.6,
                reliability=0.92,
                provenance="DERIVED",
            )
        ],
    )


def test_build_rationale_uses_usd_symbol_for_cost_usd() -> None:
    itin = _make_itinerary(5696.43)
    weights = {"cost": 0.4, "time": 0.25, "reliability": 0.2, "co2": 0.1, "risk": 0.05}
    r1 = _build_rationale(itin, weights, rank=1)
    r2 = _build_rationale(itin, weights, rank=2)
    assert "Cost $5,696" in r1
    assert "₹" not in r1
    assert "Cost $5,696" in r2
    assert "₹" not in r2


def test_effective_dwell_days_caps_delivered_shipment_at_actual_arrival() -> None:
    eta = datetime(2026, 11, 4, 12, 0, tzinfo=UTC)
    actual_on_time = datetime(2026, 11, 4, 12, 0, tzinfo=UTC)
    actual_3d_late = eta + timedelta(days=3)
    now = eta + timedelta(days=55)

    delivered_on_time = SimpleNamespace(
        status=ShipmentStatus.DELIVERED,
        legs=[SimpleNamespace(status=LegStatus.COMPLETED, actual_arrival=actual_on_time)],
    )
    delivered_late = SimpleNamespace(
        status=ShipmentStatus.DELIVERED,
        legs=[SimpleNamespace(status=LegStatus.COMPLETED, actual_arrival=actual_3d_late)],
    )
    delivered_no_actual = SimpleNamespace(
        status=ShipmentStatus.DELIVERED,
        legs=[SimpleNamespace(status=LegStatus.COMPLETED, actual_arrival=None)],
    )
    in_transit = SimpleNamespace(
        status=ShipmentStatus.IN_TRANSIT,
        legs=[SimpleNamespace(status=LegStatus.IN_PROGRESS, actual_arrival=None)],
    )
    cancelled = SimpleNamespace(
        status=ShipmentStatus.CANCELLED,
        legs=[SimpleNamespace(status=LegStatus.CANCELLED, actual_arrival=None)],
    )

    assert effective_dwell_days(delivered_on_time, eta, now) == 0
    assert effective_dwell_days(delivered_late, eta, now) == 3
    assert effective_dwell_days(delivered_no_actual, eta, now) == 0
    assert effective_dwell_days(in_transit, eta, now) == 55
    assert effective_dwell_days(cancelled, eta, now) == 0
    assert effective_dwell_days(in_transit, None, now) == 0
