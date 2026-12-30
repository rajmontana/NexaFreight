#!/usr/bin/env python3
"""Dry-run-by-default digital-twin steady-state rebalance script.

Archives aged ``DELIVERED`` shipments (older than ``--older-than-days``) to
``Provenance.HISTORICAL`` so active Control Tower KPIs stay representative
without deleting rows or breaking audit trails.

Safety contract:
- Defaults to **DRY RUN** (read-only). Database writes happen ONLY when
  ``--apply`` is explicitly passed.
- Never run against production without explicit operator approval.
"""

from __future__ import annotations

import argparse
import asyncio
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from nexafreight.database import get_session_factory
from nexafreight.enums import AlertStatus, Provenance, ShipmentStatus
from nexafreight.models import Alert, Shipment


async def rebalance(
    session: AsyncSession,
    *,
    older_than_days: int,
    apply: bool,
    now: datetime | None = None,
) -> dict[str, int]:
    """Inspect (and optionally archive) stale DELIVERED shipments."""
    ref_now = now or datetime.now(UTC)
    cutoff = ref_now - timedelta(days=older_than_days)

    active_stmt = (
        select(Shipment.status, func.count(Shipment.id))
        .where(Shipment.provenance != Provenance.HISTORICAL)
        .group_by(Shipment.status)
    )
    status_counts = {str(k): int(v) for k, v in (await session.execute(active_stmt)).all()}

    open_alerts = int(
        (
            await session.execute(
                select(func.count(Alert.id)).where(Alert.status == AlertStatus.OPEN)
            )
        ).scalar_one()
        or 0
    )

    candidate_stmt = select(Shipment).where(
        Shipment.status == ShipmentStatus.DELIVERED,
        Shipment.provenance != Provenance.HISTORICAL,
        Shipment.strictest_sla_deadline.is_not(None),
        Shipment.strictest_sla_deadline < cutoff,
    )
    candidates = list((await session.execute(candidate_stmt)).scalars().all())

    total_active = sum(status_counts.values())
    active_non_delivered = sum(
        cnt for st, cnt in status_counts.items() if st != str(ShipmentStatus.DELIVERED)
    )

    print(f"MODE: {'APPLY' if apply else 'DRY-RUN (no writes)'}")
    print(f"Cutoff (strictest_sla_deadline <): {cutoff.isoformat()}")
    print(f"Before — non-HISTORICAL shipments: {total_active} (non-DELIVERED: {active_non_delivered})")
    print(f"Before — status breakdown: {status_counts}")
    print(f"Before — open alerts: {open_alerts}")
    print(f"Candidates to archive -> HISTORICAL: {len(candidates)}")
    print(f"After  — non-HISTORICAL shipments: {total_active - len(candidates)}")

    if apply and candidates:
        for shp in candidates:
            shp.provenance = Provenance.HISTORICAL
        await session.commit()
        print(f"APPLIED: archived {len(candidates)} shipments to HISTORICAL.")
    elif apply:
        print("APPLIED: 0 rows matched cutoff; no changes written.")

    return {
        "before_total": total_active,
        "before_non_delivered": active_non_delivered,
        "open_alerts": open_alerts,
        "candidates": len(candidates),
        "after_total": total_active - len(candidates),
        "applied": 1 if apply else 0,
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Archive aged DELIVERED shipments to HISTORICAL (dry-run by default)."
    )
    parser.add_argument(
        "--older-than-days",
        type=int,
        default=30,
        help="Archive DELIVERED shipments with deadline older than N days (default: 30).",
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Commit changes to the database. Without this flag, runs read-only.",
    )
    args = parser.parse_args()
    if args.older_than_days < 0:
        raise ValueError("--older-than-days must be >= 0")

    async def _run() -> None:
        session_factory = get_session_factory()
        async with session_factory() as session:
            await rebalance(session, older_than_days=args.older_than_days, apply=args.apply)

    asyncio.run(_run())


if __name__ == "__main__":
    main()
