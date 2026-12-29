'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Lock } from 'lucide-react';
import {
  apiFetch,
  getAlerts,
  getDemandForecast,
  NexaHttpError,
} from '@/lib/nexafreight';
import type {
  AnalyticsEsgResponse,
  AnalyticsFinancialResponse,
  AnalyticsSlaResponse,
  DemandForecastResponse,
} from '@/lib/nexafreight/types';
import { formatInr, formatInrCompact, usdToInr } from '@/lib/format/inr';
import { deriveAtRisk, deriveOnTime } from '@/lib/analytics/kpi';
import LoadingGlobe from '@/components/LoadingGlobe';
import { ProvenanceChip } from '@/components/ProvenanceBadge';
import RerouteOptions from '@/components/RerouteOptions';
import {
  AnimatedDialog,
  DraftingButton,
  SlidingNumber,
  SlidingTabPill,
} from '@/components/ui/animate';
import { useTheme } from '@/store/useThemeStore';
import { useAuthStore } from '@/store/useAuthStore';

/** Never hang forever on a stalled/cold backend — 12s honest timeout. */
function withTimeout<T>(p: Promise<T>, ms = 12000): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) =>
      setTimeout(() => rej(new Error('TIMEOUT — backend unreachable')), ms),
    ),
  ]);
}

interface ChartPalette {
  ink: string;
  body: string;
  muted: string;
  surface: string;
  subtle: string;
  border: string;
  grid: string;
  primary: string;
  primaryStrong: string;
  violet: string;
  ochre: string;
  jade: string;
  crimson: string;
  cursorFill: string;
  pillJadeBg: string;
  pillCrimsonBg: string;
  pillOchreBg: string;
}

function useChartPalette(): ChartPalette {
  const { theme } = useTheme();
  return useMemo<ChartPalette>(() => {
    if (theme === 'night') {
      return {
        ink: '#EAECEF',
        body: '#D2D7E0',
        muted: '#9097A3',
        surface: '#16191F',
        subtle: '#1E222A',
        border: 'rgba(255, 255, 255, 0.10)',
        grid: 'rgba(255, 255, 255, 0.08)',
        primary: '#509CFF',
        primaryStrong: '#74B8FF',
        violet: '#8B7FD4',
        ochre: '#D4A032',
        jade: '#2BA88A',
        crimson: '#E54D62',
        cursorFill: 'rgba(80, 156, 255, 0.08)',
        pillJadeBg: 'rgba(43, 168, 138, 0.16)',
        pillCrimsonBg: 'rgba(229, 77, 98, 0.16)',
        pillOchreBg: 'rgba(212, 160, 50, 0.16)',
      };
    }
    return {
      ink: '#1C1B18',
      body: '#3A382F',
      muted: '#69685F',
      surface: '#FFFFFF',
      subtle: '#ECEBE3',
      border: 'rgba(28, 27, 24, 0.14)',
      grid: 'rgba(28, 27, 24, 0.10)',
      primary: '#2E6B9E',
      primaryStrong: '#1F4D74',
      violet: '#5F509D',
      ochre: '#A7531B',
      jade: '#0F6B5B',
      crimson: '#B63245',
      cursorFill: 'rgba(46, 107, 158, 0.06)',
      pillJadeBg: 'rgba(15, 107, 91, 0.10)',
      pillCrimsonBg: 'rgba(182, 50, 69, 0.10)',
      pillOchreBg: 'rgba(167, 83, 27, 0.10)',
    };
  }, [theme]);
}

function modeBarColor(mode: string, p: ChartPalette): string {
  switch (mode.toUpperCase()) {
    case 'SEA':
    case 'OCEAN':
      return p.primaryStrong;
    case 'AIR':
      return p.crimson;
    case 'ROAD':
      return p.ochre;
    case 'RAIL':
      return p.jade;
    default:
      return p.violet;
  }
}

type Bundle = {
  scorecard: AnalyticsFinancialResponse | null;
  sla: AnalyticsSlaResponse | null;
  esg: AnalyticsEsgResponse | null;
};

/* ── Shared Editorial Primitives ── */

function KpiTile({
  label,
  children,
  sub,
  pill,
  pillTone = 'jade',
  palette,
}: {
  label: string;
  children: React.ReactNode;
  sub?: string;
  pill?: string;
  pillTone?: 'jade' | 'crimson' | 'ochre';
  palette: ChartPalette;
}) {
  const pillStyle: React.CSSProperties =
    pillTone === 'crimson'
      ? { color: palette.crimson, backgroundColor: palette.pillCrimsonBg }
      : pillTone === 'ochre'
        ? { color: palette.ochre, backgroundColor: palette.pillOchreBg }
        : { color: palette.jade, backgroundColor: palette.pillJadeBg };

  return (
    <div
      className="flex flex-col justify-between gap-2 rounded-[6px] border p-4 min-w-0"
      style={{
        backgroundColor: 'var(--surface-solid)',
        borderColor: 'var(--border)',
      }}
    >
      <div
        className="font-ui text-[11.5px] font-medium truncate"
        style={{ color: 'var(--ink-muted)' }}
      >
        {label}
      </div>
      <div
        className="font-display text-[26px] xl:text-[28px] font-semibold tracking-tight leading-none tabular-nums"
        style={{ color: 'var(--ink-loud)' }}
      >
        {children}
      </div>
      <div className="flex items-center gap-2 min-h-[20px]">
        {pill ? (
          <span
            className="inline-flex items-center px-2 py-0.5 rounded-full font-ui text-[10.5px] font-semibold whitespace-nowrap"
            style={pillStyle}
          >
            {pill}
          </span>
        ) : sub ? (
          <span
            className="font-ui text-[11px] truncate"
            style={{ color: 'var(--ink-muted)' }}
          >
            {sub}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function ChartCard({
  title,
  mod,
  provenance,
  className = '',
  children,
}: {
  title: string;
  mod?: string;
  provenance?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={`rounded-[8px] border p-4 sm:p-5 flex flex-col min-w-0 ${className}`}
      style={{
        backgroundColor: 'var(--surface-solid)',
        borderColor: 'var(--border)',
      }}
    >
      <header className="flex items-center justify-between gap-2 mb-4">
        <h2
          className="font-display text-[15px] font-semibold tracking-tight m-0 truncate"
          style={{ color: 'var(--ink-loud)' }}
        >
          {title}
        </h2>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          {mod && (
            <span
              className="px-2 py-0.5 rounded-full font-ui text-[10px] font-medium"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--ink-muted)',
              }}
            >
              {mod}
            </span>
          )}
          {provenance && (
            <span
              className="hidden sm:inline-flex px-2 py-0.5 rounded-full border font-mono text-[9px] tracking-[0.04em]"
              style={{
                borderColor: 'var(--border)',
                color: 'var(--ink-muted)',
              }}
            >
              {provenance}
            </span>
          )}
        </div>
      </header>
      {children}
    </section>
  );
}

function LedgerBarRow({
  label,
  inr,
  frac,
  color,
  emphasize = false,
}: {
  label: string;
  inr: number;
  frac: number;
  color: string;
  emphasize?: boolean;
}) {
  const pct = Math.max(1.5, Math.min(100, frac * 100));
  return (
    <div className="flex items-center gap-3">
      <span
        className="w-[116px] sm:w-[132px] flex-shrink-0 font-ui text-[12.5px] truncate"
        style={{
          color: emphasize ? 'var(--ink-loud)' : 'var(--ink-body)',
          fontWeight: emphasize ? 600 : 400,
        }}
      >
        {label}
      </span>
      <div
        className="flex-1 h-2.5 rounded-[999px] overflow-hidden relative"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
      >
        <div
          className="h-full rounded-[999px] transition-all duration-300"
          style={{ width: `${pct}%`, backgroundColor: color }}
        />
      </div>
      <span
        className="w-[88px] text-right flex-shrink-0 font-display text-[13px] font-semibold tabular-nums"
        style={{ color: emphasize ? color : 'var(--ink-loud)' }}
      >
        {formatInrCompact(inr)}
      </span>
    </div>
  );
}

/* ── MOD-407 // DEMAND_FCST — StatsForecast AutoETS Fan Chart ── */

const DEMAND_LANES: Array<{ category: string; region: string; label: string }> = [
  { category: "Men's Footwear", region: 'Central America', label: "MEN'S APPAREL · C. AMERICA" },
  { category: 'Water Sports', region: 'Western Europe', label: 'MARITIME GEAR · W. EUROPE' },
  { category: 'Camping & Hiking', region: 'Central America', label: 'OVERLAND FREIGHT · C. AMERICA' },
];

type FcstPoint = {
  ds: string;
  hist: number | null;
  fcst: number | null;
  band: [number, number] | null;
  yhat: number;
  lo: number | null;
  hi: number | null;
  isFcst: boolean;
};

function DemandForecastPanel({ palette }: { palette: ChartPalette }) {
  const [laneIdx, setLaneIdx] = useState(0);
  const [horizon, setHorizon] = useState<30 | 60 | 90>(90);
  const [state, setState] = useState<'loading' | 'empty' | 'error' | 'done'>('loading');
  const [resp, setResp] = useState<DemandForecastResponse | null>(null);

  const lane = DEMAND_LANES[laneIdx];

  const load = useCallback(async (category: string, region: string, h: 30 | 60 | 90) => {
    setState('loading');
    try {
      const r = await withTimeout(getDemandForecast(category, region, h));
      setResp(r);
      setState(r ? 'done' : 'empty');
    } catch (err) {
      if (
        (err instanceof NexaHttpError && err.isNotFound) ||
        (err instanceof Error && err.message.includes('UNKNOWN_LANE'))
      ) {
        setResp(null);
        setState('empty');
      } else {
        setState('error');
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load(lane.category, lane.region, horizon);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load, lane.category, lane.region, horizon]);

  useEffect(() => {
    const handler = () => {
      void load(lane.category, lane.region, horizon);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('nexafreight:auth_success', handler);
      return () => window.removeEventListener('nexafreight:auth_success', handler);
    }
  }, [load, lane.category, lane.region, horizon]);

  const points: FcstPoint[] = [];
  let forecastStartDs: string | null = null;
  if (resp) {
    resp.series.forEach((p, i) => {
      const firstFcst = p.is_forecast && (i === 0 || !resp.series[i - 1].is_forecast);
      const lastHist = !p.is_forecast && Boolean(resp.series[i + 1]?.is_forecast);
      if (firstFcst) forecastStartDs = p.ds;
      points.push({
        ds: p.ds,
        hist: p.is_forecast ? null : p.yhat,
        fcst: p.is_forecast || lastHist ? p.yhat : null,
        band:
          p.is_forecast && p.yhat_lower != null && p.yhat_upper != null
            ? [p.yhat_lower, p.yhat_upper]
            : lastHist
              ? [p.yhat, p.yhat]
              : null,
        yhat: p.yhat,
        lo: p.yhat_lower,
        hi: p.yhat_upper,
        isFcst: p.is_forecast,
      });
    });
  }

  const last = points.length ? points[points.length - 1] : null;
  const spread =
    last && last.lo != null && last.hi != null && last.yhat !== 0
      ? Math.round(((last.hi - last.lo) / 2 / Math.abs(last.yhat)) * 100)
      : null;

  const dayLabel = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? iso.slice(5)
      : `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()}`;
  };

  const tooltipStyle: React.CSSProperties = {
    backgroundColor: palette.surface,
    border: `1px solid ${palette.border}`,
    borderRadius: 4,
    fontFamily: 'var(--font-mono)',
    fontSize: 11,
    color: palette.ink,
    boxShadow: 'none',
    padding: '6px 10px',
  };

  return (
    <ChartCard
      title="Demand Forecast — AutoETS Order Intake"
      mod="Forecast"
      provenance={resp ? `ML · ${resp.model_version}` : 'ML'}
    >
      {/* Controls: 3 Lane Pills + 30D | 60D | 90D SlidingTabPill */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {DEMAND_LANES.map((l, i) => {
            const active = i === laneIdx;
            return (
              <button
                key={l.label}
                type="button"
                onClick={() => setLaneIdx(i)}
                className="px-2.5 py-1 rounded-full border font-ui text-[11px] font-medium cursor-pointer transition-colors"
                style={{
                  borderColor: active ? palette.violet : 'var(--border)',
                  backgroundColor: active ? palette.violet : 'transparent',
                  color: active ? '#FFFFFF' : 'var(--ink-muted)',
                }}
              >
                {l.label}
              </button>
            );
          })}
        </div>

        <SlidingTabPill<'30' | '60' | '90'>
          layoutId="demand-horizon-pill"
          value={String(horizon) as '30' | '60' | '90'}
          onChange={(v) => setHorizon(Number(v) as 30 | 60 | 90)}
          options={[
            { value: '30', label: '30D' },
            { value: '60', label: '60D' },
            { value: '90', label: '90D' },
          ]}
        />
      </div>

      {state === 'loading' && (
        <div
          className="font-ui text-[12px] py-24 text-center"
          style={{ color: 'var(--ink-muted)' }}
        >
          Querying StatsForecast AutoETS artifact…
        </div>
      )}

      {state === 'error' && (
        <div
          className="font-ui text-[12px] font-medium py-24 text-center"
          style={{ color: palette.crimson }}
        >
          Model feed unreachable — retry from the ledger.
        </div>
      )}

      {state === 'empty' && (
        <div
          className="font-ui text-[12px] py-24 text-center"
          style={{ color: 'var(--ink-muted)' }}
        >
          No trained lane for this category and region.
        </div>
      )}

      {state === 'done' && points.length > 0 && (
        <>
          <div className="w-full h-[230px]">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <AreaChart data={points} margin={{ top: 10, right: 12, left: -8, bottom: 0 }}>
                <defs>
                  <linearGradient id="autoEtsVioletBand" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={palette.violet} stopOpacity={0.28} />
                    <stop offset="100%" stopColor={palette.violet} stopOpacity={0.07} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={palette.grid} strokeDasharray="3 4" vertical={false} />
                <XAxis
                  dataKey="ds"
                  tickFormatter={dayLabel}
                  minTickGap={42}
                  tick={{ fontFamily: 'var(--font-mono)', fontSize: 10, fill: palette.muted }}
                  axisLine={{ stroke: palette.border }}
                  tickLine={false}
                />
                <YAxis
                  width={38}
                  tick={{ fontFamily: 'var(--font-mono)', fontSize: 10, fill: palette.muted }}
                  axisLine={false}
                  tickLine={false}
                />
                {forecastStartDs && (
                  <ReferenceLine
                    x={forecastStartDs}
                    stroke={palette.violet}
                    strokeDasharray="3 3"
                    strokeOpacity={0.65}
                    label={{
                      value: 'FORECAST',
                      position: 'insideTopLeft',
                      fill: palette.violet,
                      fontSize: 9,
                      fontFamily: 'var(--font-mono)',
                    }}
                  />
                )}
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelStyle={{ color: palette.muted, fontSize: 9.5, letterSpacing: '0.1em' }}
                  itemStyle={{ color: palette.ink, fontSize: 11 }}
                  labelFormatter={(l: unknown) => `DAY · ${dayLabel(String(l))}`}
                  formatter={(v: unknown, n: unknown) => {
                    if (n === 'band') return [] as unknown as [string, string];
                    const unit = `${Number(v).toFixed(1)} ORD/DAY`;
                    return [unit, n === 'hist' ? 'OBSERVED' : 'FORECAST ŷ'];
                  }}
                />
                <Area
                  dataKey="band"
                  stroke="none"
                  fill="url(#autoEtsVioletBand)"
                  connectNulls={false}
                  isAnimationActive={false}
                />
                <Line
                  dataKey="hist"
                  stroke={palette.ink}
                  strokeWidth={1.75}
                  dot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
                <Line
                  dataKey="fcst"
                  stroke={palette.violet}
                  strokeWidth={2}
                  strokeDasharray="5 3"
                  dot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-2 mt-2.5 pt-2.5 border-t font-ui text-[11px]"
            style={{ borderColor: 'var(--border)', color: 'var(--ink-muted)' }}
          >
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block w-3.5 border-t-2"
                  style={{ borderColor: palette.ink }}
                />
                Observed
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block w-3.5 border-t-2 border-dashed"
                  style={{ borderColor: palette.violet }}
                />
                Forecast ŷ
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block w-2.5 h-2 rounded-[2px]"
                  style={{ backgroundColor: palette.violet, opacity: 0.3 }}
                />
                {horizon}-day CI band
              </span>
            </div>
            {last && (
              <span className="tabular-nums">
                Day-{horizon} ŷ {last.yhat.toFixed(1)} ord/day
                {spread != null ? ` · CI ±${spread}%` : ''} ·{' '}
                {resp?.horizon_snapshot.toUpperCase()}
              </span>
            )}
          </div>
        </>
      )}
    </ChartCard>
  );
}

/* ── Main InsightsCharts Component ── */

export default function InsightsCharts() {
  const router = useRouter();
  const palette = useChartPalette();
  const { user } = useAuthStore();
  const canExecute = user?.role === 'ADMIN' || user?.role === 'OPERATOR';

  const [state, setState] = useState<'loading' | 'error' | 'done'>('loading');
  const [bundle, setBundle] = useState<Bundle>({
    scorecard: null,
    sla: null,
    esg: null,
  });

  // MOD-406 Recovery modal resolution state
  const [resolvingShipmentId, setResolvingShipmentId] = useState<string | null>(null);
  const [activeOptionsAlertId, setActiveOptionsAlertId] = useState<string | null>(null);
  const [recoveryNote, setRecoveryNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState('loading');
    const [scorecard, sla, esg] = await Promise.allSettled([
      withTimeout(
        apiFetch<AnalyticsFinancialResponse>('/api/analytics/scorecard', {
          method: 'GET',
        }),
      ),
      withTimeout(
        apiFetch<AnalyticsSlaResponse>('/api/analytics/sla', { method: 'GET' }),
      ),
      withTimeout(
        apiFetch<AnalyticsEsgResponse>('/api/analytics/esg', { method: 'GET' }),
      ),
    ]);
    const pick = <T,>(r: PromiseSettledResult<T>): T | null =>
      r.status === 'fulfilled' ? r.value : null;
    const next: Bundle = {
      scorecard: pick(scorecard),
      sla: pick(sla),
      esg: pick(esg),
    };
    setBundle(next);
    setState(next.scorecard || next.sla || next.esg ? 'done' : 'error');
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    const handler = () => {
      void load();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('nexafreight:auth_success', handler);
      return () => window.removeEventListener('nexafreight:auth_success', handler);
    }
  }, [load]);

  useEffect(() => {
    if (!activeOptionsAlertId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[data-escape-layer="shortcuts"]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setActiveOptionsAlertId(null);
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [activeOptionsAlertId]);

  const handleReviewRecovery = async (shipmentId: string) => {
    if (!canExecute) return;
    setResolvingShipmentId(shipmentId);
    setRecoveryNote(null);
    try {
      const res = await withTimeout(getAlerts({ status: 'OPEN' }));
      const match = (res.alerts ?? []).find((a) => a.shipment_id === shipmentId);
      if (match) {
        setActiveOptionsAlertId(match.id);
      } else {
        setRecoveryNote(
          `No open alert matched ${shipmentId.slice(0, 8).toUpperCase()} — opening queue.`,
        );
        router.push(`/alerts?shipment=${encodeURIComponent(shipmentId)}`);
      }
    } catch {
      router.push(`/alerts?shipment=${encodeURIComponent(shipmentId)}`);
    } finally {
      setResolvingShipmentId(null);
    }
  };

  if (state === 'loading') {
    return (
      <div className="flex items-center justify-center min-h-[420px]">
        <LoadingGlobe caption="Loading analytics…" size={280} />
      </div>
    );
  }

  if (state === 'error') {
    return (
      <div className="flex flex-col items-center justify-center min-h-[380px] gap-4 px-4">
        <div
          className="font-mono text-[12px] tracking-[0.1em] border rounded-[4px] px-4 py-3 text-center"
          style={{
            color: palette.crimson,
            borderColor: palette.crimson,
            backgroundColor: palette.pillCrimsonBg,
          }}
        >
          ANALYTICS LEDGER UNREACHABLE — CHECK THE BACKEND FEED
        </div>
        <DraftingButton
          type="button"
          variant="primary"
          onClick={() => void load()}
          className="font-ui text-[12px] font-medium"
        >
          RETRY SYNC
        </DraftingButton>
      </div>
    );
  }

  const sc = bundle.scorecard;
  const sla = bundle.sla;
  const esg = bundle.esg;

  const month = sc?.month ?? null;
  const barData = sc
    ? (['day', 'week', 'month'] as const).map((p) => ({
        name: p.toUpperCase(),
        shipments: sc[p]?.shipments ?? 0,
        revenue: Math.round(usdToInr(sc[p]?.total_revenue ?? 0)),
      }))
    : [];

  const slaRows = sla?.rows ?? [];
  const onTimeKpi = deriveOnTime(sla);
  const atRiskKpi = deriveAtRisk(sla);
  const atRisk = atRiskKpi.value ?? 0;
  const onTimePct =
    onTimeKpi.value !== null ? Math.round(onTimeKpi.value * 10) / 10 : null;
  const trend = slaRows.slice(0, 40).map((r, i) => ({
    name: String(i + 1),
    days: r.days_to_deadline ?? 0,
  }));

  const co2 = (esg?.rows ?? []).reduce((s, r) => s + (r.kg_co2 || 0), 0);
  const byMode = new Map<string, { t: number; n: number; savings: number[] }>();
  for (const r of esg?.rows ?? []) {
    const m = byMode.get(r.mode) ?? { t: 0, n: 0, savings: [] };
    m.t += (r.kg_co2 || 0) / 1000;
    m.n += 1;
    if (r.vs_air_co2_saving_pct != null) m.savings.push(r.vs_air_co2_saving_pct);
    byMode.set(r.mode, m);
  }
  const modeRows = [...byMode.entries()]
    .map(([name, m]) => ({
      name,
      tonnes: Number(m.t.toFixed(1)),
      saving: m.savings.length
        ? Math.round(m.savings.reduce((a, b) => a + b, 0) / m.savings.length)
        : null,
    }))
    .sort((a, b) => b.tonnes - a.tonnes);

  // Average saving vs air for KPI tile pill (if present)
  const allSavings = (esg?.rows ?? [])
    .map((r) => r.vs_air_co2_saving_pct)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const avgVsAirSaving = allSavings.length
    ? Math.round(allSavings.reduce((a, b) => a + b, 0) / allSavings.length)
    : null;

  // Financial P&L aggregates
  const fRows = sc?.rows ?? [];
  const fin = fRows.reduce(
    (acc, r) => {
      acc.revenue += r.revenue_usd || 0;
      acc.shipping += r.shipping_cost_usd || 0;
      acc.freight += r.freight_cost_usd || 0;
      acc.sla += r.sla_penalty_usd || 0;
      acc.demurrage += r.demurrage_usd || 0;
      acc.carbon += r.carbon_cost_usd || 0;
      acc.costs += r.total_costs_usd || 0;
      acc.margin += r.margin_usd || 0;
      return acc;
    },
    {
      revenue: 0,
      shipping: 0,
      freight: 0,
      sla: 0,
      demurrage: 0,
      carbon: 0,
      costs: 0,
      margin: 0,
    },
  );
  const netMarginPct =
    fin.revenue > 0 ? Math.round((fin.margin / fin.revenue) * 1000) / 10 : null;

  const costLines: Array<[string, number, string]> = [
    ['Linehaul / Freight', fin.freight, palette.primaryStrong],
    ['Port / Base Shipping', fin.shipping, palette.violet],
    ['Delay & Demurrage', fin.demurrage, palette.ochre],
    ['SLA Penalty', fin.sla, palette.crimson],
    ['Carbon', fin.carbon, palette.jade],
  ];

  const byFinMode = new Map<
    string,
    { n: number; rev: number; cost: number; margin: number }
  >();
  for (const r of fRows) {
    const m = byFinMode.get(r.mode) ?? { n: 0, rev: 0, cost: 0, margin: 0 };
    m.n += 1;
    m.rev += r.revenue_usd || 0;
    m.cost += r.total_costs_usd || 0;
    m.margin += r.margin_usd || 0;
    byFinMode.set(r.mode, m);
  }
  const modeFin = [...byFinMode.entries()]
    .map(([mode, m]) => ({
      mode,
      ...m,
      pct: m.rev ? Math.round((m.margin / m.rev) * 1000) / 10 : null,
    }))
    .sort((a, b) => b.margin - a.margin);

  const watchlist = fRows
    .filter((r) => r.margin_pct != null)
    .sort((a, b) => (a.margin_pct ?? 0) - (b.margin_pct ?? 0))
    .slice(0, 5);

  const tooltipStyle: React.CSSProperties = {
    backgroundColor: palette.surface,
    border: `1px solid ${palette.border}`,
    borderRadius: 4,
    fontFamily: 'var(--font-mono)',
    fontSize: 11,
    color: palette.ink,
    boxShadow: 'none',
    padding: '6px 10px',
  };
  const tooltipLabelStyle: React.CSSProperties = {
    color: palette.muted,
    fontSize: 9.5,
    letterSpacing: '0.1em',
    marginBottom: 2,
  };
  const tooltipItemStyle: React.CSSProperties = {
    color: palette.ink,
    fontSize: 11,
    fontVariantNumeric: 'tabular-nums',
  };

  const marginRiskBadge = (pctRatio: number | null) => {
    const pct = (pctRatio ?? 0) * 100;
    if (pct < 10) {
      return {
        label: 'CRITICAL',
        color: palette.crimson,
        bg: palette.pillCrimsonBg,
      };
    }
    if (pct < 20) {
      return {
        label: 'WATCH',
        color: palette.ochre,
        bg: palette.pillOchreBg,
      };
    }
    return {
      label: 'NOMINAL',
      color: palette.jade,
      bg: palette.pillJadeBg,
    };
  };

  return (
    <div className="flex flex-col gap-5 px-4 sm:px-6 lg:px-8 pb-24">
      {/* 5 KPI Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <KpiTile
          label="SHIPMENTS · 30D"
          palette={palette}
          sub={sc ? 'PROVENANCE: DERIVED' : undefined}
        >
          {month ? <SlidingNumber value={month.shipments} /> : 'NO DATA'}
        </KpiTile>

        <KpiTile
          label="REVENUE · 30D"
          palette={palette}
          sub={
            month
              ? netMarginPct !== null
                ? `Margin ${netMarginPct}%`
                : `Cost ${formatInrCompact(usdToInr(month.total_shipping_cost))}`
              : undefined
          }
        >
          {month ? formatInrCompact(usdToInr(month.total_revenue)) : 'NO DATA'}
        </KpiTile>

        <KpiTile
          label="SLA AT RISK"
          palette={palette}
          pill={onTimePct !== null ? `${onTimePct}% On-Time` : undefined}
          pillTone={atRisk > 0 ? 'crimson' : 'jade'}
        >
          {sla ? <SlidingNumber value={atRisk} /> : 'NO DATA'}
        </KpiTile>

        <KpiTile
          label="FLEET CO₂"
          palette={palette}
          pill={avgVsAirSaving != null ? `-${avgVsAirSaving}% vs Air` : undefined}
          pillTone="jade"
          sub={esg ? 'Scope-3, GLEC factors' : undefined}
        >
          {esg ? `${(co2 / 1000).toFixed(1)} t` : 'NO DATA'}
        </KpiTile>

        <KpiTile
          label="PENDING EXPOSURE · 30D"
          palette={palette}
          sub={month ? 'SLA + demurrage est.' : undefined}
        >
          {month
            ? formatInrCompact(usdToInr(month.undecided_total_pending_est))
            : 'NO DATA'}
        </KpiTile>
      </div>

      {/* Row 1: MOD-401 WINDOW_PNL & MOD-402 SLA_WATCH */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartCard
          title="Shipments & Revenue by Window"
          mod="Volume & revenue"
          provenance="DERIVED"
        >
          {sc ? (
            <div className="w-full h-[240px]">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart
                  data={barData}
                  margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
                >
                  <CartesianGrid
                    stroke={palette.grid}
                    strokeDasharray="3 4"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="name"
                    tick={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 10,
                      fill: palette.muted,
                    }}
                    axisLine={{ stroke: palette.border }}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="count"
                    width={36}
                    allowDecimals={false}
                    tick={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 9.5,
                      fill: palette.primary,
                    }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="revenue"
                    orientation="right"
                    width={58}
                    tickFormatter={(v: number) =>
                      v >= 1e7
                        ? `${(v / 1e7).toFixed(v >= 1e8 ? 0 : 1)}Cr`
                        : v >= 1e5
                          ? `${Math.round(v / 1e5)}L`
                          : String(v)
                    }
                    tick={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 9.5,
                      fill: palette.muted,
                    }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelStyle={tooltipLabelStyle}
                    itemStyle={tooltipItemStyle}
                    cursor={{ fill: palette.cursorFill }}
                    formatter={(v: unknown, n: unknown) =>
                      n === 'Revenue (₹)'
                        ? [formatInr(Number(v)), 'REVENUE (₹)']
                        : [String(v), 'SHIPMENTS']
                    }
                  />
                  <Bar
                    yAxisId="count"
                    dataKey="shipments"
                    name="Shipments"
                    fill={palette.primary}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={42}
                  />
                  <Bar
                    yAxisId="revenue"
                    dataKey="revenue"
                    name="Revenue (₹)"
                    fill={palette.ink}
                    opacity={0.78}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={42}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div
              className="font-mono text-[11px] py-24 text-center"
              style={{ color: 'var(--ink-muted)' }}
            >
              NO DATA — scorecard feed absent
            </div>
          )}
        </ChartCard>

        <ChartCard
          title="Days-to-Deadline Across Watchlist"
          mod="SLA watch"
          provenance="DERIVED"
        >
          {slaRows.length ? (
            <div className="w-full h-[240px]">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <LineChart
                  data={trend}
                  margin={{ top: 8, right: 10, left: -16, bottom: 0 }}
                >
                  <CartesianGrid
                    stroke={palette.grid}
                    strokeDasharray="3 4"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="name"
                    tick={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 10,
                      fill: palette.muted,
                    }}
                    axisLine={{ stroke: palette.border }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 10,
                      fill: palette.muted,
                    }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <ReferenceLine
                    y={0}
                    stroke={palette.crimson}
                    strokeDasharray="3 3"
                    strokeOpacity={0.7}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelStyle={tooltipLabelStyle}
                    itemStyle={tooltipItemStyle}
                  />
                  <Line
                    type="monotone"
                    dataKey="days"
                    name="Days to deadline"
                    stroke={palette.primary}
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div
              className="font-mono text-[11px] py-24 text-center"
              style={{ color: 'var(--ink-muted)' }}
            >
              NO DATA — SLA feed absent
            </div>
          )}
        </ChartCard>
      </div>

      {/* Row 2: Revenue -> Cost Structure & Margin by Mode */}
      {fRows.length > 0 && (() => {
        const maxModeAbsRev = Math.max(
          1,
          ...modeFin.map((m) => Math.max(Math.abs(m.rev), Math.abs(m.margin))),
        );
        return (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <ChartCard
              title="Revenue → Cost Structure"
              mod="Cost structure"
              provenance="DERIVED"
              className="lg:col-span-7"
            >
              <div className="flex flex-col gap-3.5">
                <LedgerBarRow
                  label="Revenue"
                  inr={usdToInr(fin.revenue)}
                  frac={1}
                  color={palette.primary}
                />
                {costLines.map(([label, usd, color]) => (
                  <LedgerBarRow
                    key={label}
                    label={label}
                    inr={usdToInr(usd)}
                    frac={fin.revenue ? usd / fin.revenue : 0}
                    color={color}
                  />
                ))}
                <div
                  className="border-t pt-3.5 mt-0.5"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <LedgerBarRow
                    label={fin.margin >= 0 ? 'Net Contribution' : 'Margin Deficit'}
                    inr={usdToInr(fin.margin)}
                    frac={fin.revenue ? Math.abs(fin.margin) / fin.revenue : 0}
                    color={fin.margin >= 0 ? palette.jade : palette.crimson}
                    emphasize
                  />
                </div>
              </div>
            </ChartCard>

            <ChartCard
              title="Margin by Mode"
              mod="Mode P&L"
              className="lg:col-span-5"
            >
              <div className="flex flex-col gap-4 flex-1 justify-center">
                {modeFin.map((m) => {
                  const isPos = m.margin >= 0;
                  const barColor = isPos ? modeBarColor(m.mode, palette) : palette.crimson;
                  const barPct = Math.max(3, Math.min(100, (Math.abs(m.margin) / maxModeAbsRev) * 100));
                  const modeLabel =
                    m.mode.charAt(0).toUpperCase() + m.mode.slice(1).toLowerCase();
                  return (
                    <div key={m.mode} className="flex flex-col gap-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: modeBarColor(m.mode, palette) }}
                          />
                          <span
                            className="font-ui text-[13px] font-medium"
                            style={{ color: 'var(--ink-loud)' }}
                          >
                            {modeLabel}
                          </span>
                          <span
                            className="font-display text-[11.5px] tabular-nums"
                            style={{ color: 'var(--ink-muted)' }}
                          >
                            {m.n} shipments
                          </span>
                        </div>
                        <div className="flex items-baseline gap-2 shrink-0">
                          <span
                            className="font-display text-[13.5px] font-semibold tabular-nums"
                            style={{ color: isPos ? palette.jade : palette.crimson }}
                          >
                            {formatInrCompact(usdToInr(m.margin))}
                          </span>
                          <span
                            className="font-display text-[11.5px] font-medium tabular-nums w-[44px] text-right"
                            style={{
                              color: isPos ? 'var(--ink-muted)' : palette.crimson,
                            }}
                          >
                            {m.pct == null ? '—' : `${m.pct}%`}
                          </span>
                        </div>
                      </div>
                      <div
                        className="w-full h-2.5 rounded-[999px] overflow-hidden"
                        style={{ backgroundColor: 'var(--bg-subtle)' }}
                      >
                        <div
                          className="h-full rounded-[999px] transition-all duration-300"
                          style={{
                            width: `${barPct}%`,
                            backgroundColor: barColor,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </ChartCard>
          </div>
        );
      })()}

      {/* Row 3: Emissions by Mode & Margin Watchlist */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <ChartCard
          title="Emissions by Mode"
          mod="Scope-3"
          provenance="t CO₂e"
          className="lg:col-span-6"
        >
          {modeRows.length ? (() => {
            const maxTonnes = Math.max(1, ...modeRows.map((m) => m.tonnes));
            return (
              <div className="flex flex-col gap-4 flex-1 justify-center">
                {modeRows.map((m) => {
                  const pct = Math.max(2, Math.min(100, (m.tonnes / maxTonnes) * 100));
                  const label =
                    m.name.charAt(0).toUpperCase() + m.name.slice(1).toLowerCase();
                  const color = modeBarColor(m.name, palette);
                  return (
                    <div key={m.name} className="flex flex-col gap-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: color }}
                          />
                          <span
                            className="font-ui text-[13px] font-medium"
                            style={{ color: 'var(--ink-loud)' }}
                          >
                            {label}
                          </span>
                          {m.saving != null && m.name.toUpperCase() !== 'AIR' && (
                            <span
                              className="font-ui text-[11px]"
                              style={{ color: palette.jade }}
                            >
                              {m.saving}% vs air
                            </span>
                          )}
                        </div>
                        <span
                          className="font-display text-[13.5px] font-semibold tabular-nums whitespace-nowrap"
                          style={{ color: 'var(--ink-loud)' }}
                        >
                          {m.tonnes.toFixed(1)} t
                        </span>
                      </div>
                      <div
                        className="w-full h-2.5 rounded-[999px] overflow-hidden"
                        style={{ backgroundColor: 'var(--bg-subtle)' }}
                      >
                        <div
                          className="h-full rounded-[999px] transition-all duration-300"
                          style={{ width: `${pct}%`, backgroundColor: color }}
                        />
                      </div>
                    </div>
                  );
                })}
                <div
                  className="mt-1 pt-3 border-t flex items-center justify-between gap-2"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <span className="font-ui text-[12px]" style={{ color: 'var(--ink-muted)' }}>
                    Total fleet footprint
                  </span>
                  <span
                    className="font-display text-[14px] font-semibold tabular-nums"
                    style={{ color: 'var(--ink-loud)' }}
                  >
                    {(co2 / 1000).toFixed(1)} t CO₂e
                  </span>
                </div>
              </div>
            );
          })() : (
            <div
              className="font-mono text-[11px] py-20 text-center"
              style={{ color: 'var(--ink-muted)' }}
            >
              NO DATA — ESG feed absent
            </div>
          )}
        </ChartCard>

        <ChartCard
          title="Margin Watchlist"
          mod="Watchlist"
          className="lg:col-span-6"
        >
          {recoveryNote && (
            <div
              className="mb-2.5 px-3 py-1.5 rounded-[5px] border font-ui text-[11.5px]"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                borderColor: 'var(--border)',
                color: 'var(--ink-body)',
              }}
            >
              {recoveryNote}
            </div>
          )}

          <div
            className="divide-y flex-1"
            style={{ borderColor: 'var(--border)' }}
          >
            {watchlist.map((r) => {
              const badge = marginRiskBadge(r.margin_pct);
              const isBusy = resolvingShipmentId === r.shipment_id;
              return (
                <div
                  key={r.shipment_id}
                  className="py-2.5 flex items-center justify-between gap-3 transition-colors hover:bg-[var(--bg-subtle)]/60 -mx-2 px-2 rounded-[5px]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: badge.color }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="font-mono text-[11.5px] font-medium whitespace-nowrap"
                          style={{ color: 'var(--ink-loud)' }}
                        >
                          {r.shipment_id.slice(0, 8).toUpperCase()}
                        </span>
                        <span
                          className="font-ui text-[11px] whitespace-nowrap"
                          style={{ color: 'var(--ink-muted)' }}
                        >
                          {String(r.mode).charAt(0).toUpperCase() + String(r.mode).slice(1).toLowerCase()}
                        </span>
                      </div>
                      <span
                        className="font-ui text-[10.5px] font-medium"
                        style={{ color: badge.color }}
                      >
                        {badge.label.charAt(0) + badge.label.slice(1).toLowerCase()}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 shrink-0">
                    <div className="text-right">
                      <div
                        className="font-display text-[13.5px] font-semibold tabular-nums whitespace-nowrap leading-tight"
                        style={{
                          color:
                            (r.margin_usd || 0) >= 0
                              ? 'var(--ink-loud)'
                              : palette.crimson,
                        }}
                      >
                        {r.margin_pct == null
                          ? '—'
                          : `${(r.margin_pct * 100).toFixed(1)}%`}
                      </div>
                      <div
                        className="font-display text-[11px] tabular-nums whitespace-nowrap"
                        style={{ color: 'var(--ink-muted)' }}
                      >
                        {formatInrCompact(usdToInr(r.margin_usd || 0))}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={!canExecute || isBusy}
                      title={
                        !canExecute
                          ? 'Operator/Admin role required to execute reroutes'
                          : `Review recovery options for ${r.shipment_id}`
                      }
                      onClick={() => void handleReviewRecovery(r.shipment_id)}
                      className="inline-flex items-center gap-1 font-ui text-[12px] font-medium whitespace-nowrap cursor-pointer transition-opacity hover:opacity-75 disabled:opacity-35 disabled:cursor-not-allowed"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      <span>{isBusy ? 'Checking…' : 'Review'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
            {!watchlist.length && (
              <div
                className="py-10 text-center font-ui text-[12.5px]"
                style={{ color: 'var(--ink-muted)' }}
              >
                No calibrated margins yet.
              </div>
            )}
          </div>

          <footer
            className="mt-3 pt-2.5 border-t flex items-center justify-between gap-2"
            style={{ borderColor: 'var(--border)' }}
          >
            {!canExecute ? (
              <span
                className="inline-flex items-center gap-1.5 font-ui text-[11.5px]"
                style={{ color: 'var(--ink-muted)' }}
              >
                <Lock className="w-3 h-3" aria-hidden="true" />
                Read-only · Operator or Admin role required for recovery
              </span>
            ) : (
              <span
                className="font-ui text-[11.5px]"
                style={{ color: 'var(--ink-muted)' }}
              >
                Lowest 5 calibrated margins · live alert lookup
              </span>
            )}
          </footer>
        </ChartCard>
      </div>

      {/* Row 4: Window Ledger (DAY / WEEK / MONTH) */}
      {sc && (
        <section
          className="rounded-[6px] border p-4 sm:p-5"
          style={{
            backgroundColor: 'var(--surface-solid)',
            borderColor: 'var(--border)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <span
              className="font-display text-[14px] font-semibold"
              style={{ color: 'var(--ink-loud)' }}
            >
              Window ledger — pending SLA &amp; demurrage est. (₹)
            </span>
            <ProvenanceChip provenance={sc.provenance ?? 'DERIVED'} size="xs" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {([
              ['Day · Undecided', 'day'],
              ['Week · Undecided', 'week'],
              ['Month · Undecided', 'month'],
            ] as const).map(([label, p]) => (
              <div
                key={p}
                className="rounded-[6px] border px-3.5 py-2.5 flex items-center justify-between gap-2"
                style={{
                  borderColor: 'var(--border)',
                  backgroundColor: 'var(--surface-raised)',
                }}
              >
                <span
                  className="font-ui text-[11.5px]"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  {label}
                </span>
                <span
                  className="font-display text-[14px] font-semibold tabular-nums"
                  style={{ color: 'var(--ink-loud)' }}
                >
                  {formatInr(usdToInr(sc[p]?.undecided_total_pending_est ?? 0))}
                </span>
              </div>
            ))}
            <div
              className="rounded-[6px] border px-3.5 py-2.5 flex items-center justify-between gap-2"
              style={{
                borderColor: 'var(--border-strong)',
                backgroundColor: 'var(--bg-subtle)',
              }}
            >
              <span
                className="font-ui text-[11.5px] font-medium"
                style={{ color: 'var(--ink-body)' }}
              >
                Decided margin · 30d
              </span>
              <span
                className="font-display text-[14px] font-semibold tabular-nums"
                style={{ color: palette.jade }}
              >
                {formatInrCompact(usdToInr(sc.month?.decided_margin ?? 0))}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Row 5: MOD-407 DEMAND_FCST */}
      <DemandForecastPanel palette={palette} />

      {/* Embedded Recovery Modal when triggered from MOD-406 */}
      <AnimatedDialog
        open={Boolean(activeOptionsAlertId)}
        onClose={() => setActiveOptionsAlertId(null)}
        maxWidthClassName="max-w-4xl xl:max-w-[980px]"
        ariaLabel="Reroute trade-off desk"
        zIndexClassName="z-[1100]"
      >
        <div data-escape-layer="reroute" className="p-4 sm:p-6 max-h-[88vh] overflow-y-auto">
          <RerouteOptions
            alertId={activeOptionsAlertId}
            onApproved={() => {
              setActiveOptionsAlertId(null);
              void load();
            }}
            onClose={() => setActiveOptionsAlertId(null)}
          />
        </div>
      </AnimatedDialog>
    </div>
  );
}
