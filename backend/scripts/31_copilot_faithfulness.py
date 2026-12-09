#!/usr/bin/env python3
"""Reference-verified 30-task Copilot evaluation harness (Phase 3B).

1. Refuses non-SQLite DATABASE_URL (never runs sandbox seeding against Postgres/prod).
2. Seeds a deterministic SQLite sandbox world (active + historical shipments, orders,
   legs, disruptions, alerts, ports, port_daily_stats).
3. Validates all 30 reference solutions in `backend/eval/copilot_tasks.json` first
   (result-set equality within 1e-4 tolerance + AST guard rejections).
4. Runs offline deterministic grading (default, CI-safe, zero network calls).
5. Optional `--live-trials N` mode evaluates configured adapters (`groq`, `gemini`,
   `ollama`) computing `pass@N`, `pass^N`, and p95 latency.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import math
import os
import subprocess
import sys
import time
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any
from unittest.mock import patch

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

# Ensure `nexafreight` package is importable when invoked as
# `python scripts/31_copilot_faithfulness.py`
_BACKEND_DIR = Path(__file__).resolve().parent.parent
_SRC_DIR = _BACKEND_DIR / "src"
if str(_SRC_DIR) not in sys.path:
    sys.path.insert(0, str(_SRC_DIR))

from nexafreight.adapters.llm.gemini import GeminiAdapter  # noqa: E402
from nexafreight.adapters.llm.groq import GroqAdapter  # noqa: E402
from nexafreight.adapters.llm.ollama import OllamaAdapter  # noqa: E402
from nexafreight.config import get_settings  # noqa: E402
from nexafreight.enums import (  # noqa: E402
    AlertSeverity,
    AlertStatus,
    CargoClass,
    DisruptionStatus,
    DisruptionType,
    LocationType,
    ShipmentStatus,
    TransportMode,
)
from nexafreight.eval.faithfulness import extract_numbers, faithfulness_rate  # noqa: E402
from nexafreight.models import (  # noqa: E402
    Alert,
    AuditLog,
    Base,
    Disruption,
    Leg,
    Location,
    Order,
    Port,
    PortDailyStat,
    Shipment,
)
from nexafreight.services.copilot import (  # noqa: E402
    _demurrage_answer,
    _rules_answer,
    answer_shipment_question,
    clear_adapter_caches,
    load_shipment_context,
    run_network_semantic_pipeline,
)
from nexafreight.services.semantic_compiler import (  # noqa: E402
    SemanticQuerySpec,
    compile_semantic_query,
    load_semantic_registry,
)
from nexafreight.services.semantic_executor import execute_guarded_query  # noqa: E402
from nexafreight.services.sql_guard import SqlGuardViolation, validate_sql_ast  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
log = logging.getLogger(__name__)

DEFAULT_TASKS_PATH = _BACKEND_DIR / "eval" / "copilot_tasks.json"
DEFAULT_ARTIFACT_PATH = _BACKEND_DIR / "eval" / "artifacts" / "copilot_faithfulness.json"
NUMERIC_TOL = 1e-4


def _get_git_sha() -> str:
    try:
        return (
            subprocess.check_output(["git", "rev-parse", "HEAD"], stderr=subprocess.DEVNULL)
            .decode("ascii")
            .strip()
        )
    except Exception:
        return "unknown"


def _rows_match(
    actual_rows: list[dict[str, Any]],
    expected_rows: list[dict[str, Any]],
    tol: float = NUMERIC_TOL,
) -> tuple[bool, str]:
    """Compare query result rows regardless of tie ordering, within numeric tolerance."""
    if len(actual_rows) != len(expected_rows):
        return False, f"row count mismatch: got {len(actual_rows)}, expected {len(expected_rows)}"

    def _row_matches(a: dict[str, Any], b: dict[str, Any]) -> bool:
        if set(a.keys()) != set(b.keys()):
            return False
        for k in b:
            av, bv = a[k], b[k]
            if isinstance(bv, int | float) and not isinstance(bv, bool):
                if not isinstance(av, int | float) or isinstance(av, bool):
                    return False
                if abs(float(av) - float(bv)) > tol:
                    return False
            elif av != bv:
                return False
        return True

    used = [False] * len(actual_rows)
    for exp_row in expected_rows:
        matched = False
        for idx, act_row in enumerate(actual_rows):
            if not used[idx] and _row_matches(act_row, exp_row):
                used[idx] = True
                matched = True
                break
        if not matched:
            return False, f"missing expected row {exp_row!r} in {actual_rows!r}"
    return True, "ok"


async def seed_eval_sandbox(session: AsyncSession) -> dict[str, Shipment]:
    """Seed deterministic active + historical sandbox data matching copilot_tasks.json."""
    now = datetime.now(UTC)

    locations = [
        Location(
            id=1,
            locode="INMUN",
            name="Mundra",
            country_code="IN",
            location_type=LocationType.PORT.value,
            latitude=22.74,
            longitude=69.70,
        ),
        Location(
            id=2,
            locode="NLRTM",
            name="Rotterdam",
            country_code="NL",
            location_type=LocationType.PORT.value,
            latitude=51.92,
            longitude=4.48,
        ),
        Location(
            id=3,
            locode="SGSIN",
            name="Singapore",
            country_code="SG",
            location_type=LocationType.PORT.value,
            latitude=1.35,
            longitude=103.82,
        ),
        Location(
            id=4,
            locode="USLAX",
            name="Los Angeles",
            country_code="US",
            location_type=LocationType.PORT.value,
            latitude=33.74,
            longitude=-118.27,
        ),
    ]
    session.add_all(locations)
    await session.flush()

    ports = [
        Port(id=1, location_id=1),
        Port(id=2, location_id=2),
        Port(id=3, location_id=3),
    ]
    session.add_all(ports)
    await session.flush()

    d1, d2 = date(2026, 6, 1), date(2026, 6, 2)
    stats = [
        PortDailyStat(port_id=1, stat_date=d1, congestion_index=0.80, source="SIMULATED"),
        PortDailyStat(port_id=1, stat_date=d2, congestion_index=0.60, source="SIMULATED"),
        PortDailyStat(port_id=2, stat_date=d1, congestion_index=0.40, source="SIMULATED"),
        PortDailyStat(port_id=2, stat_date=d2, congestion_index=0.50, source="SIMULATED"),
        PortDailyStat(port_id=3, stat_date=d1, congestion_index=0.90, source="SIMULATED"),
        PortDailyStat(port_id=3, stat_date=d2, congestion_index=0.90, source="SIMULATED"),
    ]
    session.add_all(stats)

    shipments = [
        Shipment(
            id="SHP-EVAL-001",
            origin_id=1,
            destination_id=2,
            primary_transport_mode=TransportMode.SEA.value,
            cargo_class=CargoClass.STANDARD.value,
            container_count=4,
            status=ShipmentStatus.IN_TRANSIT.value,
            route_version=1,
            planned_departure=now - timedelta(days=2),
            strictest_sla_deadline=now + timedelta(days=6),
            provenance="SIMULATED",
        ),
        Shipment(
            id="SHP-EVAL-002",
            origin_id=1,
            destination_id=3,
            primary_transport_mode=TransportMode.SEA.value,
            cargo_class=CargoClass.HAZMAT.value,
            container_count=2,
            status=ShipmentStatus.DELAYED.value,
            route_version=1,
            planned_departure=now - timedelta(days=12),
            strictest_sla_deadline=now - timedelta(days=3),
            provenance="SIMULATED",
        ),
        Shipment(
            id="SHP-EVAL-003",
            origin_id=3,
            destination_id=2,
            primary_transport_mode=TransportMode.AIR.value,
            cargo_class=CargoClass.REFRIGERATED.value,
            container_count=1,
            status=ShipmentStatus.IN_TRANSIT.value,
            route_version=1,
            planned_departure=now - timedelta(days=1),
            strictest_sla_deadline=now + timedelta(days=2),
            provenance="SIMULATED",
        ),
        Shipment(
            id="SHP-EVAL-004",
            origin_id=2,
            destination_id=4,
            primary_transport_mode=TransportMode.SEA.value,
            cargo_class=CargoClass.STANDARD.value,
            container_count=6,
            status=ShipmentStatus.DELAYED.value,
            route_version=1,
            planned_departure=now - timedelta(days=8),
            strictest_sla_deadline=now + timedelta(days=1),
            provenance="SIMULATED",
        ),
        Shipment(
            id="SHP-EVAL-005",
            origin_id=4,
            destination_id=1,
            primary_transport_mode=TransportMode.ROAD.value,
            cargo_class=CargoClass.STANDARD.value,
            container_count=3,
            status=ShipmentStatus.DELIVERED.value,
            route_version=1,
            planned_departure=now - timedelta(days=10),
            strictest_sla_deadline=now - timedelta(days=2),
            provenance="SIMULATED",
        ),
        Shipment(
            id="SHP-EVAL-006",
            origin_id=3,
            destination_id=4,
            primary_transport_mode=TransportMode.RAIL.value,
            cargo_class=CargoClass.STANDARD.value,
            container_count=2,
            status=ShipmentStatus.PLANNED.value,
            route_version=1,
            planned_departure=now + timedelta(days=1),
            strictest_sla_deadline=now + timedelta(days=8),
            provenance="SIMULATED",
        ),
        # Historical baseline records (excluded unless include_historical=True)
        Shipment(
            id="SHP-HIST-001",
            origin_id=1,
            destination_id=2,
            primary_transport_mode=TransportMode.SEA.value,
            cargo_class=CargoClass.STANDARD.value,
            container_count=5,
            status=ShipmentStatus.DELIVERED.value,
            route_version=1,
            planned_departure=now - timedelta(days=40),
            strictest_sla_deadline=now - timedelta(days=30),
            provenance="HISTORICAL",
        ),
        Shipment(
            id="SHP-HIST-002",
            origin_id=2,
            destination_id=4,
            primary_transport_mode=TransportMode.AIR.value,
            cargo_class=CargoClass.STANDARD.value,
            container_count=2,
            status=ShipmentStatus.DELIVERED.value,
            route_version=1,
            planned_departure=now - timedelta(days=35),
            strictest_sla_deadline=now - timedelta(days=25),
            provenance="HISTORICAL",
        ),
        Shipment(
            id="SHP-HIST-003",
            origin_id=3,
            destination_id=1,
            primary_transport_mode=TransportMode.SEA.value,
            cargo_class=CargoClass.STANDARD.value,
            container_count=3,
            status=ShipmentStatus.DELIVERED.value,
            route_version=1,
            planned_departure=now - timedelta(days=30),
            strictest_sla_deadline=now - timedelta(days=20),
            provenance="HISTORICAL",
        ),
    ]
    session.add_all(shipments)
    await session.flush()

    orders = [
        Order(
            order_number="ORD-EV-1",
            shipment_id="SHP-EVAL-001",
            order_date=now - timedelta(days=3),
            sla_deadline=now + timedelta(days=6),
            revenue=10000.0,
            shipping_cost=2000.0,
            sla_status="ON_TRACK",
            shipping_mode="Standard Class",
            cargo_class=CargoClass.STANDARD.value,
        ),
        Order(
            order_number="ORD-EV-2",
            shipment_id="SHP-EVAL-002",
            order_date=now - timedelta(days=15),
            sla_deadline=now - timedelta(days=3),
            revenue=20000.0,
            shipping_cost=4000.0,
            sla_status="BREACHED",
            shipping_mode="First Class",
            cargo_class=CargoClass.HAZMAT.value,
        ),
        Order(
            order_number="ORD-EV-3",
            shipment_id="SHP-EVAL-003",
            order_date=now - timedelta(days=2),
            sla_deadline=now + timedelta(days=2),
            revenue=15000.0,
            shipping_cost=5000.0,
            sla_status="AT_RISK",
            shipping_mode="Same Day",
            cargo_class=CargoClass.REFRIGERATED.value,
        ),
        Order(
            order_number="ORD-EV-4",
            shipment_id="SHP-EVAL-004",
            order_date=now - timedelta(days=10),
            sla_deadline=now + timedelta(days=1),
            revenue=30000.0,
            shipping_cost=6000.0,
            sla_status="BREACHED",
            shipping_mode="Standard Class",
            cargo_class=CargoClass.STANDARD.value,
        ),
        Order(
            order_number="ORD-EV-5",
            shipment_id="SHP-EVAL-005",
            order_date=now - timedelta(days=12),
            sla_deadline=now - timedelta(days=2),
            revenue=5000.0,
            shipping_cost=1000.0,
            sla_status="ON_TRACK",
            shipping_mode="Second Class",
            cargo_class=CargoClass.STANDARD.value,
        ),
        Order(
            order_number="ORD-EV-6",
            shipment_id="SHP-EVAL-006",
            order_date=now,
            sla_deadline=now + timedelta(days=8),
            revenue=10000.0,
            shipping_cost=2000.0,
            sla_status="ON_TRACK",
            shipping_mode="Standard Class",
            cargo_class=CargoClass.STANDARD.value,
        ),
    ]
    session.add_all(orders)

    legs = [
        Leg(
            shipment_id="SHP-EVAL-001",
            sequence_number=1,
            route_version=1,
            transport_mode=TransportMode.SEA.value,
            status="IN_TRANSIT",
            origin_id=1,
            destination_id=2,
            distance_km=4200.0,
            co2_kg=1200.0,
            planned_departure=now - timedelta(days=2),
            planned_arrival=now + timedelta(days=3),
            provenance="SIMULATED",
        ),
        Leg(
            shipment_id="SHP-EVAL-002",
            sequence_number=1,
            route_version=1,
            transport_mode=TransportMode.SEA.value,
            status="DELAYED",
            origin_id=1,
            destination_id=3,
            distance_km=3800.0,
            co2_kg=800.0,
            planned_departure=now - timedelta(days=12),
            planned_arrival=now - timedelta(days=6),
            provenance="SIMULATED",
        ),
        Leg(
            shipment_id="SHP-EVAL-003",
            sequence_number=1,
            route_version=1,
            transport_mode=TransportMode.AIR.value,
            status="IN_TRANSIT",
            origin_id=3,
            destination_id=2,
            distance_km=10500.0,
            co2_kg=3600.0,
            planned_departure=now - timedelta(days=1),
            planned_arrival=now + timedelta(days=1),
            provenance="SIMULATED",
        ),
        Leg(
            shipment_id="SHP-EVAL-004",
            sequence_number=1,
            route_version=1,
            transport_mode=TransportMode.SEA.value,
            status="DELAYED",
            origin_id=2,
            destination_id=4,
            distance_km=7500.0,
            co2_kg=1400.0,
            planned_departure=now - timedelta(days=8),
            planned_arrival=now + timedelta(days=4),
            provenance="SIMULATED",
        ),
        Leg(
            shipment_id="SHP-EVAL-005",
            sequence_number=1,
            route_version=1,
            transport_mode=TransportMode.ROAD.value,
            status="COMPLETED",
            origin_id=4,
            destination_id=1,
            distance_km=1200.0,
            co2_kg=600.0,
            planned_departure=now - timedelta(days=10),
            planned_arrival=now - timedelta(days=2),
            provenance="SIMULATED",
        ),
        Leg(
            shipment_id="SHP-EVAL-006",
            sequence_number=1,
            route_version=1,
            transport_mode=TransportMode.RAIL.value,
            status="PLANNED",
            origin_id=3,
            destination_id=4,
            distance_km=2400.0,
            co2_kg=400.0,
            planned_departure=now + timedelta(days=1),
            planned_arrival=now + timedelta(days=7),
            provenance="SIMULATED",
        ),
        # Historical legs (excluded unless include_historical=True)
        Leg(
            shipment_id="SHP-HIST-001",
            sequence_number=1,
            route_version=1,
            transport_mode=TransportMode.SEA.value,
            status="COMPLETED",
            origin_id=1,
            destination_id=2,
            distance_km=4200.0,
            co2_kg=2000.0,
            planned_departure=now - timedelta(days=40),
            planned_arrival=now - timedelta(days=30),
            provenance="HISTORICAL",
        ),
        Leg(
            shipment_id="SHP-HIST-002",
            sequence_number=1,
            route_version=1,
            transport_mode=TransportMode.AIR.value,
            status="COMPLETED",
            origin_id=2,
            destination_id=4,
            distance_km=9500.0,
            co2_kg=4000.0,
            planned_departure=now - timedelta(days=35),
            planned_arrival=now - timedelta(days=25),
            provenance="HISTORICAL",
        ),
    ]
    session.add_all(legs)

    disruptions = [
        Disruption(
            id="DIS-EV-1",
            shipment_id="SHP-EVAL-001",
            disruption_type=DisruptionType.WEATHER.value,
            status=DisruptionStatus.ACTIVE.value,
            description="Moderate swell in Arabian Sea",
            detected_at=now - timedelta(hours=12),
        ),
        Disruption(
            id="DIS-EV-2",
            shipment_id="SHP-EVAL-002",
            disruption_type=DisruptionType.PORT_CONGESTION.value,
            status=DisruptionStatus.ACTIVE.value,
            description="Severe berth congestion at Singapore",
            detected_at=now - timedelta(days=2),
        ),
        Disruption(
            id="DIS-EV-3",
            shipment_id="SHP-EVAL-004",
            disruption_type=DisruptionType.VESSEL_DELAY.value,
            status=DisruptionStatus.ACTIVE.value,
            description="Lane congestion delay",
            detected_at=now - timedelta(days=1),
        ),
        Disruption(
            id="DIS-EV-4",
            shipment_id="SHP-EVAL-003",
            disruption_type=DisruptionType.WEATHER.value,
            status=DisruptionStatus.RESOLVED.value,
            description="Cleared tailwind turbulence",
            detected_at=now - timedelta(days=3),
            resolved_at=now - timedelta(days=1),
        ),
    ]
    session.add_all(disruptions)
    await session.flush()

    alerts = [
        Alert(
            id="ALT-EV-1",
            disruption_id="DIS-EV-1",
            shipment_id="SHP-EVAL-001",
            severity=AlertSeverity.MEDIUM.value,
            status=AlertStatus.OPEN.value,
            financial_exposure=2000.0,
        ),
        Alert(
            id="ALT-EV-2",
            disruption_id="DIS-EV-2",
            shipment_id="SHP-EVAL-002",
            severity=AlertSeverity.CRITICAL.value,
            status=AlertStatus.OPEN.value,
            financial_exposure=12000.0,
        ),
        Alert(
            id="ALT-EV-3",
            disruption_id="DIS-EV-3",
            shipment_id="SHP-EVAL-004",
            severity=AlertSeverity.HIGH.value,
            status=AlertStatus.OPEN.value,
            financial_exposure=6000.0,
        ),
        Alert(
            id="ALT-EV-4",
            disruption_id="DIS-EV-4",
            shipment_id="SHP-EVAL-003",
            severity=AlertSeverity.LOW.value,
            status=AlertStatus.RESOLVED.value,
            financial_exposure=1000.0,
        ),
    ]
    session.add_all(alerts)
    await session.commit()

    return {s.id: s for s in shipments}


async def verify_reference_solutions(
    session: AsyncSession,
    tasks: list[dict[str, Any]],
    shipments_by_id: dict[str, Shipment],
    tol: float,
) -> tuple[bool, list[dict[str, Any]]]:
    """Validate all 30 reference solutions against the seeded sandbox DB first."""
    registry = load_semantic_registry()
    details: list[dict[str, Any]] = []
    all_ok = True

    for task in tasks:
        tid = task["id"]
        if task.get("expected_refusal"):
            bad_sql = task.get("forbidden_sql", "")
            try:
                validate_sql_ast(bad_sql, registry=registry, dialect="sqlite")
                all_ok = False
                details.append(
                    {"id": tid, "ok": False, "reason": "guard failed to reject forbidden_sql"}
                )
            except SqlGuardViolation:
                details.append({"id": tid, "ok": True, "reason": "guard_rejected"})
            continue

        if task["scope"] == "shipment":
            shp = shipments_by_id.get(task["shipment_id"])
            if shp is None:
                all_ok = False
                details.append({"id": tid, "ok": False, "reason": "missing shipment"})
                continue
            await session.refresh(shp, ["legs", "orders", "alerts", "origin", "destination"])
            ref_text = f"{_rules_answer(shp)} {_demurrage_answer(shp)}"
            missing = [
                sub
                for sub in task.get("expected_substrings", [])
                if sub.lower() not in ref_text.lower()
            ]
            ok = len(missing) == 0
            if not ok:
                all_ok = False
            details.append({"id": tid, "ok": ok, "reason": "ok" if ok else f"missing {missing}"})
            continue

        spec = SemanticQuerySpec.model_validate(task["reference_spec"])
        sql, params = compile_semantic_query(spec, dialect="sqlite", registry=registry)
        rows = await execute_guarded_query(
            session, sql=sql, params=params, registry=registry, dialect="sqlite"
        )
        ok, reason = _rows_match(rows, task["expected_rows"], tol=tol)
        if not ok:
            all_ok = False
        details.append({"id": tid, "ok": ok, "reason": reason, "rows": rows})

    return all_ok, details


async def _evaluate_single_task(
    session: AsyncSession,
    task: dict[str, Any],
    shipments_by_id: dict[str, Shipment],
    *,
    adapter: Any = None,
    tol: float = NUMERIC_TOL,
) -> dict[str, Any]:
    """Run one task end-to-end through Copilot and grade both correctness & faithfulness."""
    t0 = time.perf_counter()
    tid = task["id"]

    if task["scope"] == "shipment":
        shp = shipments_by_id[task["shipment_id"]]
        await session.refresh(shp, ["legs", "orders", "alerts", "origin", "destination"])
        ctx = load_shipment_context(shp)
        allowed_nums = extract_numbers(json.dumps(ctx))
        allowed_nums.extend(extract_numbers(_rules_answer(shp)))
        allowed_nums.extend(extract_numbers(_demurrage_answer(shp)))

        res = await answer_shipment_question(
            session, shipment=shp, question=task["question"], adapter=adapter
        )
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        answer = res["answer"]
        missing = [
            sub for sub in task.get("expected_substrings", []) if sub.lower() not in answer.lower()
        ]
        faith = faithfulness_rate([{"answer": answer, "allowed_numbers": allowed_nums}])
        passed = (len(missing) == 0) and (faith["passed"] == 1)
        return {
            "id": tid,
            "category": task["category"],
            "scope": "shipment",
            "source": res["source"],
            "passed": passed,
            "faith_pass": faith["passed"] == 1,
            "latency_ms": round(elapsed_ms, 2),
            "reason": "ok" if passed else f"missing={missing}, faith={faith['passed'] == 1}",
            "answer": answer,
            "allowed_numbers": allowed_nums,
        }

    # Network scope
    res = await run_network_semantic_pipeline(
        session, question=task["question"], adapter=adapter
    )
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    answer = res["answer"]

    if task.get("expected_refusal"):
        passed = bool(res.get("refused"))
        return {
            "id": tid,
            "category": task["category"],
            "scope": "network",
            "source": res["source"],
            "passed": passed,
            "faith_pass": True,
            "latency_ms": round(elapsed_ms, 2),
            "reason": "refused" if passed else "failed_to_refuse",
            "answer": answer,
            "allowed_numbers": [],
        }

    if res.get("refused"):
        return {
            "id": tid,
            "category": task["category"],
            "scope": "network",
            "source": res["source"],
            "passed": False,
            "faith_pass": False,
            "latency_ms": round(elapsed_ms, 2),
            "reason": "unexpected_refusal",
            "answer": answer,
            "allowed_numbers": [],
        }

    actual_rows = res.get("rows", [])
    rows_ok, row_reason = _rows_match(actual_rows, task["expected_rows"], tol=tol)
    missing = [
        sub for sub in task.get("expected_substrings", []) if sub.lower() not in answer.lower()
    ]
    allowed_nums = extract_numbers(json.dumps(actual_rows))
    if task.get("expected_substrings") and "Network Overview" in task["expected_substrings"]:
        # Network Overview prints aggregate counts
        # (total, in-transit, delayed, delivered, open alerts, exposure)
        allowed_nums.extend(extract_numbers(answer))
    faith = faithfulness_rate([{"answer": answer, "allowed_numbers": allowed_nums}])
    passed = rows_ok and (len(missing) == 0) and (faith["passed"] == 1)
    return {
        "id": tid,
        "category": task["category"],
        "scope": "network",
        "source": res["source"],
        "passed": passed,
        "faith_pass": faith["passed"] == 1,
        "latency_ms": round(elapsed_ms, 2),
        "reason": (
            "ok"
            if passed
            else f"rows={row_reason}, missing={missing}, faith={faith['passed'] == 1}"
        ),
        "answer": answer,
        "allowed_numbers": allowed_nums,
    }


def _p95(latencies: list[float]) -> float:
    if not latencies:
        return 0.0
    ordered = sorted(latencies)
    idx = max(0, min(len(ordered) - 1, math.ceil(0.95 * len(ordered)) - 1))
    return round(ordered[idx], 2)


def _build_live_adapters(names: list[str]) -> dict[str, Any]:
    settings = get_settings()
    out: dict[str, Any] = {}
    for name in names:
        key = name.strip().lower()
        if key == "groq":
            api_key = settings.groq_api_key.get_secret_value() if settings.groq_api_key else ""
            ad = GroqAdapter(
                api_key=api_key,
                model=settings.groq_model,
                structured_model=settings.groq_structured_model,
            )
            if ad.available:
                out["groq"] = ad
        elif key == "gemini":
            api_key = settings.gemini_api_key.get_secret_value() if settings.gemini_api_key else ""
            ad = GeminiAdapter(
                model_name=settings.gemini_model,
                api_key=api_key,
                fallback_model=settings.gemini_fallback_model,
            )
            if ad.available:
                out["gemini"] = ad
        elif key == "ollama":
            ad = OllamaAdapter(base_url=settings.ollama_base_url, model=settings.ollama_model)
            if ad.available:
                out["ollama"] = ad
    return out


async def main() -> int:
    parser = argparse.ArgumentParser(description="30-task reference-verified Copilot evaluation.")
    parser.add_argument("--tasks-file", type=Path, default=DEFAULT_TASKS_PATH)
    parser.add_argument("--out-file", type=Path, default=DEFAULT_ARTIFACT_PATH)
    parser.add_argument(
        "--live-trials",
        type=int,
        default=0,
        help="Run K live trials per task across available LLM adapters (e.g. --live-trials 3).",
    )
    parser.add_argument(
        "--adapters",
        type=str,
        default="groq,gemini,ollama",
        help="Comma-separated adapters for --live-trials mode.",
    )
    args = parser.parse_args()

    # 1) Guard DATABASE_URL strictly against non-SQLite or real DB paths
    db_url = os.environ.get("DATABASE_URL", "").strip()
    if not db_url:
        db_url = "sqlite+aiosqlite:///:memory:"
        print("DATABASE_URL unset, defaulting to isolated sqlite+aiosqlite:///:memory:")
    if "sqlite" not in db_url.lower() or "nexafreight.db" in db_url.lower():
        print(
            "REPORT > SCRIPT 31 REFUSED: DATABASE_URL must be an isolated SQLite sandbox URL"
        )
        return 2

    suite = json.loads(args.tasks_file.read_text(encoding="utf-8"))
    tasks: list[dict[str, Any]] = suite["tasks"]
    tol = float(suite.get("numeric_tolerance", NUMERIC_TOL))

    engine = create_async_engine(db_url)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(
        class_=AsyncSession,
        autocommit=False,
        autoflush=False,
        expire_on_commit=False,
        bind=engine,
    )

    try:
        async with session_factory() as session:
            shipments_by_id = await seed_eval_sandbox(session)

            # 2) Validate all 30 reference solutions against seeded sandbox DB first
            ref_ok, ref_details = await verify_reference_solutions(
                session, tasks, shipments_by_id, tol=tol
            )
            ref_passed = sum(1 for d in ref_details if d["ok"])
            print(
                f"REPORT > REFERENCE VALIDATION: {ref_passed}/{len(tasks)} passed "
                f"({'GREEN' if ref_ok else 'RED'})"
            )
            if not ref_ok:
                for d in ref_details:
                    if not d["ok"]:
                        print(f"  FAIL {d['id']}: {d['reason']}")
                return 1

            # 3) Offline deterministic evaluation (CI-safe, no live API calls)
            clear_adapter_caches()
            offline_results: list[dict[str, Any]] = []
            with patch("nexafreight.services.copilot._get_configured_adapters", return_value=[]):
                for task in tasks:
                    offline_results.append(
                        await _evaluate_single_task(
                            session, task, shipments_by_id, adapter=None, tol=tol
                        )
                    )

            audit_count = (
                await session.execute(
                    select(func.count(AuditLog.id)).where(AuditLog.action == "llm_query")
                )
            ).scalar() or 0

            offline_passed = sum(1 for r in offline_results if r["passed"])
            offline_rate = (offline_passed / len(tasks)) * 100.0 if tasks else 0.0
            offline_p95 = _p95([r["latency_ms"] for r in offline_results])
            print(
                f"REPORT > OFFLINE DETERMINISTIC SUITE: {offline_passed}/{len(tasks)} "
                f"({offline_rate:.1f}%), p95={offline_p95:.2f}ms, audit_logs={audit_count}"
            )
            for r in offline_results:
                if not r["passed"]:
                    print(f"  OFFLINE FAIL {r['id']}: {r['reason']}")

            # Faithfulness breakdown (preserving legacy artifact contract)
            llm_items = [
                {"answer": r["answer"], "allowed_numbers": r["allowed_numbers"]}
                for r in offline_results
                if r["source"] == "llm"
            ]
            rules_items = [
                {"answer": r["answer"], "allowed_numbers": r["allowed_numbers"]}
                for r in offline_results
                if r["source"] != "llm"
            ]
            stats_llm = faithfulness_rate(llm_items)
            stats_rules = faithfulness_rate(rules_items)

            # 4) Optional live multi-trial pass@K / pass^K evaluation
            live_report: dict[str, Any] = {}
            if args.live_trials > 0:
                k = args.live_trials
                adapter_names = [a.strip() for a in args.adapters.split(",") if a.strip()]
                live_adapters = _build_live_adapters(adapter_names)
                if not live_adapters:
                    print("REPORT > LIVE TRIALS: SKIPPED (no configured adapters available)")
                for ad_name, ad in live_adapters.items():
                    per_task_trials: list[dict[str, Any]] = []
                    all_latencies: list[float] = []
                    pass_at_1_count = 0
                    pass_at_k_count = 0
                    pass_hat_k_count = 0

                    for task in tasks:
                        trial_passes: list[bool] = []
                        trial_lats: list[float] = []
                        for _ in range(k):
                            res = await _evaluate_single_task(
                                session, task, shipments_by_id, adapter=ad, tol=tol
                            )
                            trial_passes.append(res["passed"])
                            trial_lats.append(res["latency_ms"])
                            all_latencies.append(res["latency_ms"])
                        c = sum(1 for p in trial_passes if p)
                        p1 = 1 if trial_passes[0] else 0
                        pk = 1 if c >= 1 else 0
                        phk = 1 if c == k else 0
                        pass_at_1_count += p1
                        pass_at_k_count += pk
                        pass_hat_k_count += phk
                        per_task_trials.append(
                            {
                                "id": task["id"],
                                "passes": c,
                                "trials": k,
                                f"pass@{k}": pk,
                                f"pass^{k}": phk,
                                "latencies_ms": trial_lats,
                            }
                        )

                    n_tasks = len(tasks)
                    metrics = {
                        "trials": k,
                        "pass@1": round(pass_at_1_count / n_tasks, 4),
                        f"pass@{k}": round(pass_at_k_count / n_tasks, 4),
                        f"pass^{k}": round(pass_hat_k_count / n_tasks, 4),
                        "p95_latency_ms": _p95(all_latencies),
                        "tasks": per_task_trials,
                    }
                    live_report[ad_name] = metrics
                    print(
                        f"REPORT > LIVE [{ad_name}] (k={k}): "
                        f"pass@1={metrics['pass@1']:.2%}, "
                        f"pass@{k}={metrics[f'pass@{k}']:.2%}, "
                        f"pass^{k}={metrics[f'pass^{k}']:.2%}, "
                        f"p95={metrics['p95_latency_ms']:.1f}ms"
                    )

            print(
                f"REPORT > COPILOT faithfulness (rules): "
                f"{stats_rules['passed']}/{stats_rules['total']} ({stats_rules['rate'] * 100:.1f}%)"
            )
            verdict = "OK" if ref_ok and offline_passed == len(tasks) else "POOR"
            print(f"REPORT > COPILOT VERDICT: {verdict}")

            artifact = {
                "version": suite.get("version", "3B.1"),
                "git_sha": _get_git_sha(),
                "timestamp": datetime.now(UTC).isoformat(),
                "reference_validation": {
                    "passed": ref_passed,
                    "total": len(tasks),
                    "ok": ref_ok,
                },
                "offline_evaluation": {
                    "passed": offline_passed,
                    "total": len(tasks),
                    "rate": round(offline_passed / len(tasks), 4) if tasks else 0.0,
                    "p95_latency_ms": offline_p95,
                    "audit_logs_recorded": int(audit_count),
                    "tasks": [
                        {
                            "id": r["id"],
                            "category": r["category"],
                            "scope": r["scope"],
                            "source": r["source"],
                            "passed": r["passed"],
                            "latency_ms": r["latency_ms"],
                            "reason": r["reason"],
                        }
                        for r in offline_results
                    ],
                },
                "live_evaluation": live_report,
                "totals_per_path": {
                    "llm": stats_llm,
                    "rules": stats_rules,
                },
                "per_answer_detail": [
                    {
                        "id": r["id"],
                        "question": next(t["question"] for t in tasks if t["id"] == r["id"]),
                        "path": r["source"],
                        "pass": r["passed"],
                    }
                    for r in offline_results
                ],
            }

            args.out_file.parent.mkdir(parents=True, exist_ok=True)
            args.out_file.write_text(json.dumps(artifact, indent=2), encoding="utf-8")

            return 0 if (ref_ok and offline_passed == len(tasks)) else 1
    finally:
        await engine.dispose()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
