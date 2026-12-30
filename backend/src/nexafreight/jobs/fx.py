"""Frankfurter USD->INR reference rate into parameter_empirical."""
from __future__ import annotations

import math
from datetime import UTC, datetime, time
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from nexafreight.jobs.http import get_json
from nexafreight.models.parameter import ParameterEmpirical

_URL = "https://api.frankfurter.dev/v1/latest?from=USD&to=INR"
_KEY = "fx.usd_inr"
_SOURCE = "Frankfurter (ECB reference rates)"
_METHOD = "nightly job: USD->INR reference rate, unit INR per 1 USD"


async def run_fx(session: AsyncSession) -> str:
    """Fetch the latest USD->INR rate and upsert it. Returns a summary with drift."""
    payload = await get_json(_URL)
    rate = float(payload["rates"]["INR"])
    if not math.isfinite(rate) or rate <= 0.0:
        raise ValueError(f"Invalid USD/INR FX rate received from Frankfurter: {rate!r}")
    rate_date = payload["date"]  # e.g. "2026-09-26"

    as_of = datetime.combine(
        datetime.fromisoformat(rate_date).date(), time.min, tzinfo=UTC
    )

    row = await session.execute(select(ParameterEmpirical).where(ParameterEmpirical.key == _KEY))
    existing = row.scalar_one_or_none()

    previous_rate: float | None = None
    if existing is None:
        session.add(ParameterEmpirical(
            key=_KEY, value=f"{rate:.4f}", unit="INR per USD",
            source=_SOURCE, as_of=as_of,
            derivation_method=_METHOD, sample_count=1,
        ))
    else:
        try:
            parsed_prev = float(existing.value)
            if math.isfinite(parsed_prev) and parsed_prev > 0.0:
                previous_rate = parsed_prev
        except (TypeError, ValueError):
            previous_rate = None
        existing.value = f"{rate:.4f}"
        existing.unit = "INR per USD"
        existing.as_of = as_of
        existing.source = _SOURCE
        existing.derivation_method = _METHOD
        existing.sample_count = (existing.sample_count or 0) + 1

    await session.commit()

    # remove legacy dotted key written by nightly runs before OPS-FIX-1; safe to delete once fx.usd_inr exists.
    legacy_row = await session.execute(select(ParameterEmpirical).where(ParameterEmpirical.key == "fx.usd.inr"))
    legacy_obj = legacy_row.scalar_one_or_none()
    if legacy_obj is not None:
        await session.delete(legacy_obj)
        await session.commit()

    if previous_rate is not None:
        drift_abs = rate - previous_rate
        drift_pct = (drift_abs / previous_rate) * 100.0
        return (
            f"fx.usd_inr={rate:.4f} "
            f"(as_of {rate_date}, prev={previous_rate:.4f}, "
            f"drift={drift_abs:+.4f} / {drift_pct:+.2f}%)"
        )
    return f"fx.usd_inr={rate:.4f} (as_of {rate_date}, prev=None, drift=N/A)"
