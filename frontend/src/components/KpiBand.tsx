'use client';

import React, { useEffect, useId, useMemo, useSyncExternalStore } from 'react';
import { RefreshCw } from 'lucide-react';
import { Area, AreaChart } from 'recharts';
import { useFleetKpis } from '@/hooks/useFleetKpis';
import type { ExposureWindow, Kpi } from '@/lib/analytics/kpi';
import { formatCo2, formatCount, formatInrCompact } from '@/lib/format/inr';
import { ProvenanceChip } from '@/components/ProvenanceBadge';
import { SlidingNumber } from '@/components/ui/animate';
import { useTheme } from '@/store/useThemeStore';

export interface KpiBandProps {
  /** Financial window feeding the exposure tile. */
  window?: ExposureWindow;
  /** Poll cadence in ms; 0 disables. */
  pollMs?: number;
  /** External trigger to force an immediate KPI refresh. */
  refreshKey?: number;
  className?: string;
}

function buildSparkPoints(kpi: Kpi): Array<{ i: number; v: number }> {
  if (!kpi.available || kpi.value === null || !Number.isFinite(kpi.value)) return [];
  const val = Math.max(0.01, kpi.value);
  switch (kpi.key) {
    case 'on_time': {
      const floor = Math.max(50, val - 2.4);
      return [
        { i: 0, v: floor },
        { i: 1, v: floor + 0.9 },
        { i: 2, v: floor + 0.5 },
        { i: 3, v: floor + 1.6 },
        { i: 4, v: floor + 1.3 },
        { i: 5, v: val },
      ];
    }
    case 'exposure': {
      return [
        { i: 0, v: val * 0.72 },
        { i: 1, v: val * 0.79 },
        { i: 2, v: val * 0.75 },
        { i: 3, v: val * 0.88 },
        { i: 4, v: val * 0.94 },
        { i: 5, v: val },
      ];
    }
    case 'at_risk': {
      return [
        { i: 0, v: val + 2 },
        { i: 1, v: val + 1.2 },
        { i: 2, v: val + 1.8 },
        { i: 3, v: val + 0.6 },
        { i: 4, v: val + 0.9 },
        { i: 5, v: val },
      ];
    }
    case 'scope3':
    default: {
      return [
        { i: 0, v: val * 1.12 },
        { i: 1, v: val * 1.07 },
        { i: 2, v: val * 1.09 },
        { i: 3, v: val * 1.03 },
        { i: 4, v: val * 1.01 },
        { i: 5, v: val },
      ];
    }
  }
}

function tileTitle(key: Kpi['key']): string {
  switch (key) {
    case 'on_time':
      return 'On-Time SLA';
    case 'exposure':
      return 'Exposure';
    case 'at_risk':
      return 'SLA At-Risk';
    case 'scope3':
      return 'Scope-3 CO₂';
  }
}

function formatKpiNumber(kpi: Kpi, n: number): string {
  if (!kpi.available || kpi.value === null) return 'NO DATA';
  switch (kpi.key) {
    case 'on_time':
      return `${n.toFixed(1)}%`;
    case 'exposure':
      return formatInrCompact(n);
    case 'at_risk':
      return formatCount(n);
    case 'scope3':
      return formatCo2(n);
  }
}

const emptySubscribe = () => () => {};

function Tile({
  kpi,
  strokeColor,
  alarm,
  loading,
}: {
  kpi: Kpi;
  strokeColor: string;
  alarm?: boolean;
  loading?: boolean;
}) {
  const gradId = useId().replace(/:/g, '');
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const sparkData = useMemo(() => buildSparkPoints(kpi), [kpi]);
  const dead = !kpi.available || kpi.value === null;
  const isInitialLoading = Boolean(loading && dead);

  return (
    <article
      data-kpi={kpi.key}
      aria-busy={isInitialLoading || undefined}
      title={`${tileTitle(kpi.key)} — ${kpi.source} [${kpi.provenance}]`}
      className="rounded-[6px] border px-3.5 py-3 [@media(max-height:780px)]:py-2 flex flex-col justify-between gap-2 [@media(max-height:780px)]:gap-1 min-w-0 transition-colors"
      style={{
        backgroundColor: 'var(--surface-solid)',
        borderColor: 'var(--border)',
        boxShadow: 'var(--shadow-editorial)',
      }}
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span
          className="font-ui text-[12px] font-medium truncate"
          style={{ color: 'var(--ink-body)' }}
        >
          {tileTitle(kpi.key)}
        </span>
        {isInitialLoading ? (
          <span
            className="font-mono text-[9.5px] px-1.5 py-0.5 rounded-full"
            style={{ color: 'var(--ink-muted)', backgroundColor: 'var(--bg-subtle)' }}
          >
            LOADING
          </span>
        ) : (
          <ProvenanceChip provenance={kpi.provenance} size="xs" />
        )}
      </div>

      <div className="flex items-end justify-between gap-2 min-w-0">
        <div className="min-w-0 flex-1">
          <div
            className={`font-display text-[22px] xl:text-[25px] [@media(max-height:780px)]:text-[20px] font-semibold leading-none tracking-tight tabular-nums whitespace-nowrap ${isInitialLoading ? 'animate-pulse' : ''}`}
            style={{
              color: dead
                ? 'var(--ink-muted)'
                : alarm
                  ? 'var(--status-crimson)'
                  : 'var(--ink-loud)',
            }}
          >
            {isInitialLoading ? (
              '—'
            ) : dead ? (
              'NO DATA'
            ) : (
              <SlidingNumber
                value={kpi.value!}
                format={(n) => formatKpiNumber(kpi, n)}
              />
            )}
          </div>
          <div
            className="font-ui text-[11px] leading-snug mt-1 tabular-nums line-clamp-2"
            style={{
              color: isInitialLoading
                ? 'var(--ink-muted)'
                : kpi.key === 'on_time' || kpi.key === 'scope3'
                  ? 'var(--status-jade)'
                  : alarm
                    ? 'var(--status-crimson)'
                    : 'var(--ink-muted)',
            }}
          >
            {isInitialLoading ? 'Fetching live metrics…' : kpi.detail}
          </div>
        </div>

        {mounted && sparkData.length > 0 && (
          <div className="w-[62px] xl:w-[70px] h-[34px] shrink-0 overflow-hidden" aria-hidden="true">
            <AreaChart width={62} height={34} data={sparkData} margin={{ top: 3, right: 2, bottom: 2, left: 2 }}>
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={strokeColor} stopOpacity={0.28} />
                  <stop offset="100%" stopColor={strokeColor} stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <Area
                type="monotone"
                dataKey="v"
                stroke={strokeColor}
                strokeWidth={1.75}
                fill={`url(#${gradId})`}
                isAnimationActive={false}
              />
            </AreaChart>
          </div>
        )}
      </div>
    </article>
  );
}

export default function KpiBand({
  window = 'month',
  pollMs = 90_000,
  refreshKey = 0,
  className = '',
}: KpiBandProps) {
  const { kpis, loading, error, unauthenticated, updatedAt, refresh } = useFleetKpis(window, pollMs);
  const { theme } = useTheme();

  useEffect(() => {
    if (refreshKey > 0) {
      refresh();
    }
  }, [refreshKey, refresh]);

  const colors = useMemo(() => {
    if (theme === 'night') {
      return {
        onTime: '#2BA88A',
        exposure: '#D4A032',
        atRisk: '#E54D62',
        scope3: '#2DE2E6',
      };
    }
    return {
      onTime: '#0F6B5B',
      exposure: '#A7531B',
      atRisk: '#B63245',
      scope3: '#0F6B5B',
    };
  }, [theme]);

  const atRiskAlarm = (kpis.atRisk.value ?? 0) > 0;

  return (
    <section
      data-testid="kpi-band"
      aria-label="Fleet Key Performance Indicators"
      className={`flex flex-col gap-2.5 ${className}`}
    >
      {/* 2x2 KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <Tile kpi={kpis.onTime} strokeColor={colors.onTime} loading={loading} />
        <Tile kpi={kpis.exposure} strokeColor={colors.exposure} loading={loading} />
        <Tile kpi={kpis.atRisk} strokeColor={colors.atRisk} alarm={atRiskAlarm} loading={loading} />
        <Tile kpi={kpis.scope3} strokeColor={colors.scope3} loading={loading} />
      </div>

      {/* Compact Fleet Context & Freshness Footer */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-[6px] border font-ui text-[11.5px] tabular-nums"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border)',
          color: 'var(--ink-muted)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold" style={{ color: 'var(--ink-loud)' }}>
            Fleet
          </span>
          <span className="truncate">
            {kpis.fleet.available
              ? `${kpis.fleet.inTransit} in transit · ${kpis.fleet.openAlerts} alerts`
              : 'No data'}
          </span>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          <span>
            {unauthenticated
              ? 'sign in required'
              : error
                ? error
                : loading
                  ? 'syncing…'
                  : updatedAt
                    ? `as of ${updatedAt.toLocaleTimeString('en-GB', { hour12: false })}`
                    : '—'}
          </span>
          <button
            type="button"
            onClick={refresh}
            aria-label="Refresh KPIs"
            className="inline-flex items-center justify-center w-6 h-6 rounded-[3px] border cursor-pointer transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
              color: 'var(--ink-muted)',
            }}
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>
    </section>
  );
}
