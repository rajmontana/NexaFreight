'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  getAlerts,
  getAnalyticsScorecard,
  getAnalyticsSummary,
  hasToken,
} from '@/lib/nexafreight/client';
import type {
  Alert,
  AnalyticsFinancialResponse,
  AnalyticsSummaryResponse,
} from '@/lib/nexafreight/types';
import { formatInrCompact, usdToInr } from '@/lib/format/inr';

function withTimeout<T>(p: Promise<T>, ms = 12000): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) =>
      setTimeout(() => rej(new Error('TIMEOUT — backend unreachable')), ms)
    ),
  ]);
}

export interface OperatorInsightsStripProps {
  refreshKey?: number;
  className?: string;
}

function InsightCard({
  label,
  value,
  sub,
  tone,
  onClick,
}: {
  label: string;
  value: string;
  sub: string;
  tone: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={`${label} — click to inspect`}
      className="text-left rounded-[6px] border px-3 py-2.5 flex flex-col justify-between gap-1 min-w-0 w-full transition-colors cursor-pointer hover:border-[var(--accent-primary)]"
      style={{
        backgroundColor: 'var(--surface-solid)',
        borderColor: 'var(--border)',
      }}
    >
      <span
        className="font-ui text-[10.5px] font-medium break-words"
        style={{ color: 'var(--ink-muted)' }}
      >
        {label}
      </span>
      <span
        className="font-mono text-[13px] font-semibold leading-snug tabular-nums break-words"
        style={{ color: tone }}
      >
        {value}
      </span>
      <span
        className="font-mono text-[9.5px] leading-snug tabular-nums break-words"
        style={{ color: 'var(--ink-muted)' }}
      >
        {sub}
      </span>
    </button>
  );
}

export default function OperatorInsightsStrip({
  refreshKey = 0,
  className = '',
}: OperatorInsightsStripProps) {
  const router = useRouter();
  const [summary, setSummary] = useState<AnalyticsSummaryResponse | null>(null);
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [alertTotalCount, setAlertTotalCount] = useState<number | null>(null);
  const [alertTotalExposure, setAlertTotalExposure] = useState<number | null>(null);
  const [score, setScore] = useState<AnalyticsFinancialResponse | null>(null);
  const [unauthenticated, setUnauthenticated] = useState(false);

  const load = useCallback(async () => {
    if (!hasToken()) {
      setUnauthenticated(true);
      return;
    }
    setUnauthenticated(false);
    const [rSummary, rAlerts, rScore] = await Promise.allSettled([
      withTimeout(getAnalyticsSummary()),
      withTimeout(getAlerts({ status: 'OPEN' })),
      withTimeout(getAnalyticsScorecard()),
    ]);
    setSummary(rSummary.status === 'fulfilled' ? rSummary.value : null);
    setAlerts(rAlerts.status === 'fulfilled' ? rAlerts.value.alerts : null);
    setAlertTotalCount(
      rAlerts.status === 'fulfilled'
        ? (rAlerts.value.open_count ?? rAlerts.value.total ?? rAlerts.value.alerts.length)
        : null
    );
    setAlertTotalExposure(
      rAlerts.status === 'fulfilled' && rAlerts.value.total_exposure_usd != null
        ? rAlerts.value.total_exposure_usd
        : null
    );
    setScore(rScore.status === 'fulfilled' ? rScore.value : null);
  }, []);

  useEffect(() => {
    const initTimer = window.setTimeout(() => {
      void load();
    }, 0);
    const t = setInterval(() => {
      void load();
    }, 60_000);
    return () => {
      window.clearTimeout(initTimer);
      clearInterval(t);
    };
  }, [load, refreshKey]);

  useEffect(() => {
    if (!unauthenticated) return;
    const retry = setTimeout(() => {
      void load();
    }, 1000);
    return () => clearTimeout(retry);
  }, [unauthenticated, load]);

  useEffect(() => {
    const handler = () => {
      void load();
    };
    if (typeof globalThis.window !== 'undefined') {
      globalThis.window.addEventListener('nexafreight:auth_success', handler);
      return () => globalThis.window.removeEventListener('nexafreight:auth_success', handler);
    }
  }, [load]);

  if (!summary && !alerts && !score) return null;

  // 1. EXCEPTIONS
  const open = alerts ?? [];
  const rank: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
  const worstSev = open.reduce<string>(
    (w, a) => ((rank[a.severity] ?? 0) > (rank[w] ?? 0) ? a.severity : w),
    ''
  );
  const openCount = alertTotalCount ?? summary?.open_alerts ?? open.length;
  const exposure =
    alertTotalExposure ?? open.reduce((s, a) => s + (a.financial_exposure || 0), 0);
  const excTone =
    worstSev === 'CRITICAL' || worstSev === 'HIGH'
      ? 'var(--status-crimson)'
      : openCount
        ? 'var(--accent-ochre)'
        : 'var(--status-jade)';

  // 2. DEMURRAGE · 30D
  const fRows = score?.rows ?? [];
  const demRows = fRows.filter((r) => (r.demurrage_usd || 0) > 0);
  const demTotal = demRows.reduce((s, r) => s + (r.demurrage_usd || 0), 0);

  // 3. MODAL DISPATCH
  const shipList = summary?.shipments ?? [];
  let seaCount = 0;
  let airCount = 0;
  let railCount = 0;
  let roadCount = 0;
  for (const s of shipList) {
    const m = (s.mode || '').toUpperCase();
    if (m === 'SEA' || m === 'OCEAN') seaCount++;
    else if (m === 'AIR') airCount++;
    else if (m === 'RAIL') railCount++;
    else if (m === 'ROAD') roadCount++;
  }
  const hasModes = seaCount + airCount + railCount + roadCount > 0;

  return (
    <section
      aria-label="Operator pulse — live operational insights"
      className={`grid grid-cols-1 sm:grid-cols-3 gap-2 min-w-0 ${className}`}
    >
      <InsightCard
        label="EXCEPTIONS · OPEN"
        value={openCount ? `${openCount} OPEN` : 'CLEAR'}
        sub={
          openCount
            ? `${worstSev || '—'} · ${formatInrCompact(usdToInr(exposure))}`
            : 'NO OPEN ALERTS'
        }
        tone={excTone}
        onClick={() => router.push('/alerts')}
      />

      <InsightCard
        label="DEMURRAGE · 30D"
        value={demTotal ? formatInrCompact(usdToInr(demTotal)) : '₹0'}
        sub={demRows.length ? `${demRows.length} charged` : 'NO DEMURRAGE'}
        tone={demTotal ? 'var(--accent-ochre)' : 'var(--status-jade)'}
        onClick={() => router.push('/insights')}
      />

      <InsightCard
        label="MODAL DISPATCH"
        value={
          hasModes
            ? `${seaCount} SEA · ${airCount} AIR · ${railCount} RAIL · ${roadCount} ROAD`
            : `${summary?.total_shipments ?? 0} ACTIVE`
        }
        sub={`${summary?.in_transit ?? 0} in transit · ${summary?.delivered ?? 0} delivered`}
        tone="var(--accent-primary)"
        onClick={() => router.push('/shipments')}
      />
    </section>
  );
}
