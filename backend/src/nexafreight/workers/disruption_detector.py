"""Disruption detector worker (Definitive Plan — Phase 8).

Schedule per Definitive Plan §Phase 2:
  1. Port congestion scan — APScheduler cron, daily at 06:00 UTC
     (jobs themselves are importable and individually callable for tests).
  2. Vessel delay scan — interval 15min (planned vs actual progress on live
     sea legs; the AIS listener remains the real-time position source).
Each candidate becomes a Disruption row; the alert pipeline
(process_disruption) runs per candidate to raise alerts.

Cron: hour=6 daily. max_instances=1, coalesce=True.
"""

from __future__ import annotations

import json
import logging
import math
from datetime import UTC, datetime

from sqlalchemy import select

from nexafreight.config import get_settings
from nexafreight.enums import (
    AlertStatus,
    DisruptionStatus,
    DisruptionType,
    LegStatus,
    TransportMode,
)
from nexafreight.models import Disruption, Leg, Location, PositionReport
from nexafreight.services.alert_engine import process_disruption
from nexafreight.services.disruption_detector import (
    DetectionCandidate,
    check_port_congestion,
    check_vessel_delay,
)

logger = logging.getLogger(__name__)

JOB_ID = "nexafreight_disruption_detector"
SCHEDULER_INTERVAL_MINUTES = 15

_EARTH_RADIUS_KM = 6371.0


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in km between two WGS84 points."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlmb / 2.0) ** 2
    return _EARTH_RADIUS_KM * 2.0 * math.asin(min(1.0, math.sqrt(a)))


def _extract_route_coords(raw_geometry: str | None) -> list[tuple[float, float]]:
    """Extract ordered (lon, lat) coordinates from GeoJSON route geometry."""
    if not raw_geometry:
        return []
    try:
        parsed = json.loads(raw_geometry)
    except (json.JSONDecodeError, TypeError):
        return []
    if not isinstance(parsed, dict):
        return []

    geo_type = parsed.get("type")
    raw_coords: list = []
    if geo_type == "LineString":
        raw_coords = parsed.get("coordinates") or []
    elif geo_type == "MultiLineString":
        for line in parsed.get("coordinates") or []:
            if isinstance(line, list):
                raw_coords.extend(line)
    elif geo_type == "Feature":
        geom = parsed.get("geometry")
        if isinstance(geom, dict):
            return _extract_route_coords(json.dumps(geom))
    elif geo_type == "FeatureCollection":
        for feat in parsed.get("features") or []:
            if isinstance(feat, dict):
                coords = _extract_route_coords(json.dumps(feat))
                if len(coords) >= 2:
                    return coords

    coords: list[tuple[float, float]] = []
    for pt in raw_coords:
        if isinstance(pt, (list, tuple)) and len(pt) >= 2:
            lon, lat = pt[0], pt[1]
            if (
                isinstance(lon, (int, float))
                and isinstance(lat, (int, float))
                and math.isfinite(lon)
                and math.isfinite(lat)
            ):
                coords.append((float(lon), float(lat)))
    return coords


def _progress_along_polyline(
    coords: list[tuple[float, float]], lat: float, lon: float
) -> float | None:
    """Project (lat, lon) onto a polyline and return fractional progress in [0, 1]."""
    if len(coords) < 2:
        return None
    seg_lengths = [
        _haversine_km(lat1, lon1, lat2, lon2)
        for (lon1, lat1), (lon2, lat2) in zip(coords, coords[1:], strict=False)
    ]
    total_km = sum(seg_lengths)
    if not math.isfinite(total_km) or total_km <= 0.0:
        return None

    best_dist_sq = math.inf
    best_along_km = 0.0
    cum_km = 0.0
    ref_cos = math.cos(math.radians(lat))

    for (lon1, lat1), (lon2, lat2), seg_km in zip(coords, coords[1:], seg_lengths, strict=False):
        dx = (lon2 - lon1) * ref_cos
        dy = lat2 - lat1
        seg_sq = dx * dx + dy * dy
        if seg_sq <= 0.0:
            t = 0.0
        else:
            px = (lon - lon1) * ref_cos
            py = lat - lat1
            t = max(0.0, min(1.0, (px * dx + py * dy) / seg_sq))
        proj_x = dx * t
        proj_y = dy * t
        dist_sq = ((lon - lon1) * ref_cos - proj_x) ** 2 + ((lat - lat1) - proj_y) ** 2
        if dist_sq < best_dist_sq:
            best_dist_sq = dist_sq
            best_along_km = cum_km + seg_km * t
        cum_km += seg_km

    return max(0.0, min(1.0, best_along_km / total_km))


_POSITION_MAX_AGE_HOURS = 6.0


async def _compute_progress_from_position(
    session,
    leg: Leg,
    *,
    now: datetime | None = None,
    max_age_hours: float = _POSITION_MAX_AGE_HOURS,
) -> float | None:
    """Compute actual progress [0, 1] from the latest fresh PositionReport for ``leg``.

    Returns None when no PositionReport telemetry exists, the latest report is
    older than ``max_age_hours``, or coordinates are insufficient (never
    fabricates 0.0).
    """
    report = (
        await session.execute(
            select(PositionReport)
            .where(PositionReport.leg_id == leg.id)
            .order_by(PositionReport.reported_at.desc(), PositionReport.id.desc())
            .limit(1)
        )
    ).scalars().first()
    if report is None:
        return None

    if now is not None and report.reported_at is not None and max_age_hours > 0:
        ref_now = now if now.tzinfo is not None else now.replace(tzinfo=UTC)
        rep_at = (
            report.reported_at
            if report.reported_at.tzinfo is not None
            else report.reported_at.replace(tzinfo=UTC)
        )
        if (ref_now - rep_at).total_seconds() > max_age_hours * 3600.0:
            return None

    lat = report.latitude
    lon = report.longitude
    if (
        lat is None
        or lon is None
        or not math.isfinite(lat)
        or not math.isfinite(lon)
    ):
        return None

    coords = _extract_route_coords(leg.route_geometry_json)
    if len(coords) >= 2:
        return _progress_along_polyline(coords, float(lat), float(lon))

    if leg.origin_id is None or leg.destination_id is None:
        return None
    origin = await session.get(Location, leg.origin_id)
    dest = await session.get(Location, leg.destination_id)
    if origin is None or dest is None:
        return None
    if (
        origin.latitude is None
        or origin.longitude is None
        or dest.latitude is None
        or dest.longitude is None
    ):
        return None
    if not (
        math.isfinite(origin.latitude)
        and math.isfinite(origin.longitude)
        and math.isfinite(dest.latitude)
        and math.isfinite(dest.longitude)
    ):
        return None

    total_km = _haversine_km(origin.latitude, origin.longitude, dest.latitude, dest.longitude)
    if not math.isfinite(total_km) or total_km <= 0.0:
        return None
    d_from_origin = _haversine_km(origin.latitude, origin.longitude, float(lat), float(lon))
    d_to_dest = _haversine_km(float(lat), float(lon), dest.latitude, dest.longitude)
    denom = d_from_origin + d_to_dest
    if not math.isfinite(denom) or denom <= 0.0:
        return None
    return max(0.0, min(1.0, d_from_origin / denom))


async def check_shipments(session, now=None) -> dict:
    """Job 1: congestion scan → Disruption rows + alerts.

    Returns a summary dict (counts) for logging/telemetry.
    """
    candidates = await check_port_congestion(session, now=now)
    created = 0
    skipped = 0

    for candidate in candidates:
        if candidate.shipment_id is None:
            skipped += 1
            continue

        # Idempotent: skip uncovered ACTIVE disruptions of the same type.
        existing = (
            await session.execute(
                select(Disruption).where(
                    Disruption.shipment_id == candidate.shipment_id,
                    Disruption.disruption_type == candidate.disruption_type,
                    Disruption.status == DisruptionStatus.ACTIVE,
                )
            )
        ).scalars().first()
        if existing is not None:
            skipped += 1
            continue

        disruption = Disruption(
            shipment_id=candidate.shipment_id,
            leg_id=candidate.leg_id,
            disruption_type=candidate.disruption_type,
            status=DisruptionStatus.ACTIVE,
            description=candidate.description,
            detected_at=datetime.now(UTC),
        )
        # NOTE: Disruption has no severity column — candidate.severity_hint
        # travels into the Alert created by process_disruption instead.
        session.add(disruption)
        await session.flush()

        alert = await process_disruption(
            session, disruption, estimated_delay_hours=candidate.estimated_delay_hours
        )
        if alert is None:
            skipped += 1
            continue
        created += 1

    await session.commit()
    summary = {"congestion_candidates": len(candidates), "created": created, "skipped": skipped}
    logger.info("Disruption scan complete: %s", summary)
    return summary


async def check_vessel_delays(session, now=None, *, progress_fn=None) -> dict:
    """Job 2: vessel delay scan over live sea legs (actual vs planned progress).

    ``progress_fn`` is injectable for tests; when omitted, actual progress is
    derived from the latest ``PositionReport`` telemetry for each leg (legs
    without telemetry are skipped rather than fabricating a delay signal).
    """
    live_legs = (
        (
            await session.execute(
                select(Leg).where(
                    Leg.status == LegStatus.IN_PROGRESS,
                    Leg.transport_mode == TransportMode.SEA,
                )
            )
        )
        .scalars()
        .all()
    )

    created = 0
    ontrack = 0
    skipped = 0
    ref_now = now if now is not None else datetime.now(UTC)
    for leg in live_legs:
        if progress_fn is not None:
            actual_progress = progress_fn(leg)
        else:
            actual_progress = await _compute_progress_from_position(
                session, leg, now=ref_now
            )
        if actual_progress is None:
            ontrack += 1
            continue
        candidate: DetectionCandidate | None = await check_vessel_delay(
            session, leg.id, actual_progress, now=ref_now
        )
        if candidate is None:
            ontrack += 1
            continue

        # Idempotent: avoid inserting duplicate ACTIVE VESSEL_DELAY alerts every sweep.
        existing = (
            await session.execute(
                select(Disruption).where(
                    Disruption.shipment_id == candidate.shipment_id,
                    Disruption.leg_id == candidate.leg_id,
                    Disruption.disruption_type == DisruptionType.VESSEL_DELAY,
                    Disruption.status == DisruptionStatus.ACTIVE,
                )
            )
        ).scalars().first()
        if existing is not None:
            skipped += 1
            continue

        disruption = Disruption(
            shipment_id=candidate.shipment_id,
            leg_id=candidate.leg_id,
            disruption_type=DisruptionType.VESSEL_DELAY,
            status=DisruptionStatus.ACTIVE,
            description=candidate.description,
            detected_at=datetime.now(UTC),
        )
        session.add(disruption)
        await session.flush()
        alert = await process_disruption(
            session, disruption, estimated_delay_hours=candidate.estimated_delay_hours
        )
        if alert is not None and str(alert.status) == AlertStatus.OPEN:
            created += 1

    await session.commit()
    summary = {
        "legs_scanned": len(live_legs),
        "on_track": ontrack,
        "alerts_created": created,
        "skipped": skipped,
    }
    logger.info("Vessel-delay scan complete: %s", summary)
    return summary


def register_jobs(scheduler, session_factory) -> None:
    """Wire both scans into an APScheduler instance (id=JOB_ID)."""
    interval_minutes = get_settings().disruption_detector_interval_minutes

    async def _run_congestion() -> None:
        async with session_factory() as session:
            await check_shipments(session)

    async def _run_vessel_delay() -> None:
        async with session_factory() as session:
            await check_vessel_delays(session)

    scheduler.add_job(
        _run_congestion,
        "cron",
        hour=6,  # plan: port congestion scan daily at 06:00
        id=f"{JOB_ID}_congestion",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=3600,
    )
    scheduler.add_job(
        _run_vessel_delay,
        "interval",
        minutes=interval_minutes,
        id=f"{JOB_ID}_vessel_delay",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=60,
    )


__all__ = [
    "JOB_ID",
    "SCHEDULER_INTERVAL_MINUTES",
    "check_shipments",
    "check_vessel_delays",
    "register_jobs",
]
