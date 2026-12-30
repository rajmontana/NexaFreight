"""Nightly runner: executes all jobs; one job failing must not kill others."""
from __future__ import annotations

from datetime import UTC, datetime, timedelta

import structlog
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from nexafreight.enums import DisruptionStatus, Provenance
from nexafreight.jobs.fx import run_fx
from nexafreight.jobs.gdacs import run_gdacs
from nexafreight.jobs.weather import run_weather
from nexafreight.models.disruption import Disruption
from nexafreight.models.external_event import ExternalEvent
from nexafreight.models.position import PositionReport
from nexafreight.models.shipment import Shipment

logger = structlog.get_logger(__name__)

_EXTERNAL_EVENT_RETENTION_DAYS = 90
_RESOLVED_SIM_DISRUPTION_RETENTION_DAYS = 60
_POSITION_REPORT_RETENTION_HOURS = 24


async def run_retention_prune(session: AsyncSession) -> str:
    """Trim aging high-churn / external rows to keep free-tier storage compact."""
    now = datetime.now(UTC)
    ext_cutoff = now - timedelta(days=_EXTERNAL_EVENT_RETENTION_DAYS)
    pos_cutoff = now - timedelta(hours=_POSITION_REPORT_RETENTION_HOURS)
    dis_cutoff = now - timedelta(days=_RESOLVED_SIM_DISRUPTION_RETENTION_DAYS)

    ext_res = await session.execute(
        delete(ExternalEvent).where(ExternalEvent.fetched_at < ext_cutoff)
    )
    pos_res = await session.execute(
        delete(PositionReport).where(PositionReport.reported_at < pos_cutoff)
    )
    sim_ship_ids = select(Shipment.id).where(Shipment.provenance == Provenance.SIMULATED)
    dis_res = await session.execute(
        delete(Disruption).where(
            Disruption.status == DisruptionStatus.RESOLVED,
            Disruption.resolved_at.is_not(None),
            Disruption.resolved_at < dis_cutoff,
            Disruption.shipment_id.in_(sim_ship_ids),
        )
    )
    await session.commit()
    return (
        f"retention: external_events={ext_res.rowcount or 0}, "
        f"position_reports={pos_res.rowcount or 0}, "
        f"resolved_sim_disruptions={dis_res.rowcount or 0}"
    )


async def run_nightly(session: AsyncSession) -> dict:
    """Run all nightly jobs and return a per-job report dict (JSON-safe)."""
    report: dict = {}

    for name, job in (
        ("fx", run_fx),
        ("gdacs", run_gdacs),
        ("weather", run_weather),
        ("retention", run_retention_prune),
    ):
        try:
            detail = await job(session)
            report[name] = {"status": "ok", "detail": detail}
        except Exception as exc:  # noqa: BLE001 - report must always build
            await session.rollback()
            logger.error("nightly_job_failed", job=name, error=str(exc))
            report[name] = {"status": "error", "detail": str(exc)[:300]}

    return report
