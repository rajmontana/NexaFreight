'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search, X } from 'lucide-react';
import { acknowledgeAlert, getAlerts, getShipments } from '@/lib/nexafreight/client';
import type { Alert, ShipmentListItem } from '@/lib/nexafreight/types';
import { formatInrCompact, usdToInr } from '@/lib/format/inr';
import LoadingGlobe from '@/components/LoadingGlobe';
import { ProvenanceChip } from '@/components/ProvenanceBadge';
import {
  DraftingButton,
  SlidingNumber,
  SlidingTabPill,
} from '@/components/ui/animate';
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

type SevBucket = 'CRITICAL' | 'WARNING' | 'INFO';
type ModeFilter = 'ALL' | 'OCEAN' | 'AIR' | 'ROAD' | 'RAIL';

function bucketOf(sev: string): SevBucket {
  const s = sev.toUpperCase();
  if (s === 'HIGH' || s === 'CRITICAL' || s === 'BREACH') return 'CRITICAL';
  if (s === 'MEDIUM' || s === 'ELEVATED') return 'WARNING';
  return 'INFO';
}

const BUCKET_COLOR: Record<SevBucket, string> = {
  CRITICAL: 'var(--status-crimson)',
  WARNING: 'var(--accent-ochre)',
  INFO: 'var(--accent-primary)',
};

function utcClock(d: string | null | undefined): string {
  if (!d) return '—:—:—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—:—:—';
  return `${String(dt.getUTCHours()).padStart(2, '0')}:${String(dt.getUTCMinutes()).padStart(2, '0')}:${String(dt.getUTCSeconds()).padStart(2, '0')} UTC`;
}

function ageOf(d: string | null | undefined, now: number): string {
  if (!d) return '—';
  const t = new Date(d).getTime();
  if (Number.isNaN(t)) return '—';
  const mins = Math.max(0, Math.floor((now - t) / 60000));
  if (mins < 60) return `${mins}M`;
  const h = Math.floor(mins / 60);
  return `${h}H ${mins % 60}M`;
}

function prettyType(t: string | null | undefined): string {
  if (!t) return 'DISRUPTION';
  return String(t).replace(/_/g, ' ');
}

function Tag({
  color,
  children,
  tinted,
}: {
  color: string;
  children: React.ReactNode;
  tinted?: boolean;
}) {
  return (
    <span
      className="inline-flex items-center px-2 py-0.5 rounded-full font-ui text-[10.5px] font-medium whitespace-nowrap border"
      style={{
        color,
        borderColor: tinted ? `color-mix(in srgb, ${color} 40%, transparent)` : 'var(--border)',
        backgroundColor: tinted ? `color-mix(in srgb, ${color} 10%, transparent)` : 'transparent',
      }}
    >
      {children}
    </span>
  );
}

function TelemetryCell({
  label,
  value,
  color,
}: {
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <div
      className="rounded-[3px] border px-2.5 py-1.5"
      style={{
        borderColor: 'var(--border)',
        backgroundColor: 'var(--surface-raised)',
      }}
    >
      <div
        className="font-ui text-[10.5px] font-medium"
        style={{ color: 'var(--ink-muted)' }}
      >
        {label}
      </div>
      <div
        className="font-display text-[13px] font-semibold tabular-nums mt-0.5 truncate"
        style={{ color: color ?? 'var(--ink-loud)' }}
      >
        {value}
      </div>
    </div>
  );
}

function QuietVignette() {
  return (
    <div className="flex flex-col items-center justify-center py-20 px-4 gap-3">
      <svg width={190} height={64} viewBox="0 0 190 64" aria-hidden="true">
        <line
          x1={4}
          y1={48}
          x2={186}
          y2={48}
          stroke="var(--accent-primary)"
          strokeWidth={0.8}
          opacity={0.45}
        />
        <g transform="translate(74 30)">
          <path
            d="M 0 14 L 4 8 L 40 8 L 40 14 Z"
            fill="none"
            stroke="var(--accent-primary)"
            strokeWidth={1.3}
          />
          <rect x={9} y={3} width={6} height={5} fill="none" stroke="var(--accent-primary)" strokeWidth={1} />
          <rect x={16} y={3} width={6} height={5} fill="none" stroke="var(--accent-primary)" strokeWidth={1} />
          <rect x={23} y={3} width={6} height={5} fill="none" stroke="var(--accent-primary)" strokeWidth={1} />
          <rect x={30} y={2} width={5} height={6} fill="none" stroke="var(--accent-primary)" strokeWidth={1} />
        </g>
        <path
          d="M 96 22 q 14 -8 28 -2"
          stroke="var(--accent-primary)"
          strokeWidth={0.9}
          fill="none"
          strokeDasharray="3 4"
          opacity={0.7}
        />
      </svg>
      <div
        className="font-ui text-[12px] font-medium text-center"
        style={{ color: 'var(--ink-muted)' }}
      >
        All lanes quiet — no active disruptions
      </div>
    </div>
  );
}

type ShipmentInfo = Pick<ShipmentListItem, 'mode' | 'origin' | 'destination'>;

export interface AlertFeedProps {
  onOpenInspector?: (shipmentId: string) => void;
  onEvaluate?: (alertId: string) => void;
  refreshKey?: number;
  highlightShipmentId?: string | null;
  onClearHighlight?: () => void;
}

export default function AlertFeed({
  onOpenInspector,
  onEvaluate,
  refreshKey,
  highlightShipmentId,
  onClearHighlight,
}: AlertFeedProps) {
  const { user } = useAuthStore();
  const canMutate = user?.role === 'ADMIN' || user?.role === 'OPERATOR';

  const [state, setState] = useState<'loading' | 'error' | 'done'>('loading');
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [alertStats, setAlertStats] = useState<{
    total: number;
    openCount: number;
    openExposure: number | null;
  }>({ total: 0, openCount: 0, openExposure: null });
  const [laneById, setLaneById] = useState<Map<string, ShipmentInfo>>(new Map());
  const [acking, setAcking] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [clock, setClock] = useState<string>('—:—:—');

  const [sevFilter, setSevFilter] = useState<'ALL' | SevBucket>('ALL');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('ALL');
  const [unresolvedOnly, setUnresolvedOnly] = useState(false);
  const [queryOverride, setQueryOverride] = useState<{
    forHighlight: string | null | undefined;
    value: string;
  } | null>(null);
  const query =
    queryOverride && queryOverride.forHighlight === highlightShipmentId
      ? queryOverride.value
      : (highlightShipmentId ?? '');

  const load = useCallback(async () => {
    setState('loading');
    try {
      const [alertRes, shipRes] = await Promise.all([
        withTimeout(getAlerts()),
        withTimeout(getShipments({ size: 100 })).catch(() => null),
      ]);
      setAlerts(alertRes.alerts ?? []);
      setAlertStats({
        total: alertRes.total ?? (alertRes.alerts?.length ?? 0),
        openCount:
          alertRes.open_count ??
          (alertRes.alerts ?? []).filter((a) => a.status === 'OPEN').length,
        openExposure: alertRes.open_exposure_usd ?? null,
      });
      const m = new Map<string, ShipmentInfo>();
      for (const s of shipRes?.items ?? []) {
        m.set(s.id, { mode: s.mode, origin: s.origin, destination: s.destination });
      }
      setLaneById(m);
      setState('done');
    } catch {
      setState('error');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load, refreshKey]);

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
    const tick = () => {
      const d = new Date();
      setClock(
        `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')} UTC`,
      );
      setNow(Date.now());
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  const ack = async (id: string) => {
    if (!canMutate) return;
    setAcking(id);
    try {
      await withTimeout(acknowledgeAlert(id, { user_id: user?.id ?? 1 }));
      await load();
    } catch {
      // Keep row's button visible — honesty over silent success
    } finally {
      setAcking(null);
    }
  };

  const counts = useMemo(() => {
    const c = {
      ALL: alerts.length,
      CRITICAL: 0,
      WARNING: 0,
      INFO: 0,
      OCEAN: 0,
      AIR: 0,
      ROAD: 0,
      RAIL: 0,
    };
    for (const a of alerts) {
      c[bucketOf(a.severity)] += 1;
      const mode = String(laneById.get(a.shipment_id)?.mode ?? '').toUpperCase();
      if (mode === 'SEA') c.OCEAN += 1;
      else if (mode && mode in c) c[mode as 'AIR' | 'ROAD' | 'RAIL'] += 1;
    }
    return c;
  }, [alerts, laneById]);

  const exposureTotal = useMemo(
    () =>
      alertStats.openExposure ??
      alerts
        .filter((a) => a.status === 'OPEN' || (!a.status && !a.acknowledged_by))
        .reduce((s, a) => s + (a.financial_exposure || 0), 0),
    [alerts, alertStats.openExposure],
  );

  const filtered = useMemo(
    () =>
      alerts.filter((a) => {
        if (sevFilter !== 'ALL' && bucketOf(a.severity) !== sevFilter) return false;
        if (modeFilter !== 'ALL') {
          const mode = String(laneById.get(a.shipment_id)?.mode ?? '').toUpperCase();
          const norm = mode === 'SEA' ? 'OCEAN' : mode;
          if (norm !== modeFilter) return false;
        }
        if (unresolvedOnly && (a.acknowledged_by || a.status === 'RESOLVED')) return false;
        if (query.trim()) {
          const hay =
            `${a.shipment_id} ${a.disruption_type ?? ''} ${a.status}`.toLowerCase();
          if (!hay.includes(query.trim().toLowerCase())) return false;
        }
        return true;
      }),
    [alerts, sevFilter, modeFilter, unresolvedOnly, query, laneById],
  );

  if (state === 'loading') {
    return (
      <div className="flex items-center justify-center min-h-[380px]">
        <LoadingGlobe caption="Loading alerts…" size={140} />
      </div>
    );
  }

  if (state === 'error') {
    return (
      <div className="flex flex-col items-center justify-center min-h-[340px] gap-4 px-4">
        <div
          className="font-ui text-[13px] font-medium border rounded-[8px] px-4 py-3 text-center"
          style={{
            color: 'var(--status-crimson)',
            borderColor: 'var(--status-crimson)',
            backgroundColor: 'var(--accent-rose-fill)',
          }}
        >
          Disruption feed unreachable — check the backend.
        </div>
        <DraftingButton
          type="button"
          variant="primary"
          onClick={() => void load()}
          className="font-ui text-[12px]"
        >
          Retry sync
        </DraftingButton>
      </div>
    );
  }

  const openAlertsDisplay =
    alertStats.openCount || alerts.filter((a) => !a.acknowledged_by).length;

  return (
    <div className="w-full">
      {/* Summary & KPI Header Strip */}
      <div
        className="border-b px-4 sm:px-6 py-5"
        style={{
          borderColor: 'var(--border)',
          backgroundColor: 'var(--bg-subtle)',
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              {counts.CRITICAL > 0 && (
                <Tag color="var(--status-crimson)" tinted>
                  Critical margin: {counts.CRITICAL >= 3 ? 'High' : 'Elevated'}
                </Tag>
              )}
              <span
                className="inline-flex items-center px-2.5 py-0.5 rounded-full font-ui text-[11px] font-medium border"
                style={{
                  color: 'var(--ink-loud)',
                  backgroundColor: 'var(--surface-solid)',
                  borderColor: 'var(--border)',
                }}
              >
                {openAlertsDisplay} open disruptions
                {alertStats.total > alerts.length
                  ? ` (${alerts.length} of ${alertStats.total})`
                  : ''}
              </span>
              <ProvenanceChip provenance="DERIVED" size="xs" />
            </div>

            <h1
              className="m-0 leading-tight"
              style={{ color: 'var(--ink-loud)' }}
            >
              <span className="font-display text-[26px] sm:text-[30px] font-semibold tracking-tight">
                Active Alerts{' '}
              </span>
              <span className="font-serif-editorial text-[28px] sm:text-[32px] font-normal">
                &amp; Disruptions
              </span>
            </h1>
            <div
              className="font-ui text-[12px] mt-1 tabular-nums"
              style={{ color: 'var(--ink-muted)' }}
            >
              Exception feed · {counts.CRITICAL} critical ·{' '}
              {counts.WARNING} warning · {counts.INFO} info
            </div>
          </div>

          <div className="flex flex-col sm:items-end gap-1.5">
            <div
              className="font-mono text-[12px] font-semibold tabular-nums"
              style={{ color: 'var(--ink-loud)' }}
            >
              {clock}
            </div>
            <div className="flex items-center gap-2">
              <ProvenanceChip provenance="REAL" size="sm" />
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border font-ui text-[11px] font-medium"
                style={{
                  color: 'var(--status-jade)',
                  borderColor: 'var(--status-jade)',
                  backgroundColor: 'var(--surface-solid)',
                }}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: 'var(--status-jade)' }}
                />
                Feed live
              </span>
            </div>
          </div>
        </div>

        {/* 3 Editorial KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">
          <div
            className="rounded-[8px] border p-3.5"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
            }}
          >
            <div
              className="font-ui text-[11.5px] font-medium"
              style={{ color: 'var(--ink-muted)' }}
            >
              Open alerts
            </div>
            <div
              className="font-display text-[26px] font-semibold leading-tight mt-1 tabular-nums tracking-tight"
              style={{
                color: counts.CRITICAL > 0 ? 'var(--status-crimson)' : 'var(--ink-loud)',
              }}
            >
              <SlidingNumber value={openAlertsDisplay} />
            </div>
            <div
              className="font-ui text-[11px] mt-1 tabular-nums"
              style={{ color: 'var(--ink-muted)' }}
            >
              {counts.CRITICAL} critical in view · {alerts.length} of{' '}
              {alertStats.total || alerts.length} loaded
            </div>
          </div>

          <div
            className="rounded-[8px] border p-3.5"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
            }}
          >
            <div
              className="font-ui text-[11.5px] font-medium"
              style={{ color: 'var(--ink-muted)' }}
            >
              Open exposure (₹)
            </div>
            <div
              className="font-display text-[26px] font-semibold leading-tight mt-1 tabular-nums tracking-tight"
              style={{ color: 'var(--ink-loud)' }}
            >
              {formatInrCompact(usdToInr(exposureTotal))}
            </div>
            <div
              className="font-ui text-[11px] mt-1"
              style={{ color: 'var(--ink-muted)' }}
            >
              Total financial exposure in INR
            </div>
          </div>

          <div
            className="rounded-[8px] border p-3.5"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
            }}
          >
            <div
              className="font-ui text-[11.5px] font-medium"
              style={{ color: 'var(--ink-muted)' }}
            >
              Mode split
            </div>
            <div
              className="font-display text-[15px] font-semibold leading-relaxed mt-2 tabular-nums"
              style={{ color: 'var(--ink-loud)' }}
            >
              Ocean {counts.OCEAN} · Air {counts.AIR} · Road {counts.ROAD}
              {counts.RAIL > 0 ? ` · Rail ${counts.RAIL}` : ''}
            </div>
            <div
              className="font-ui text-[11px] mt-1"
              style={{ color: 'var(--ink-muted)' }}
            >
              By consignment mode
            </div>
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div
        className="border-b px-4 sm:px-6 py-2.5 flex flex-wrap items-center gap-2"
        style={{
          borderColor: 'var(--border)',
          backgroundColor: 'var(--surface-raised)',
        }}
      >
        <SlidingTabPill<'ALL' | SevBucket>
          layoutId="alerts-severity-pill"
          value={sevFilter}
          onChange={setSevFilter}
          options={[
            { value: 'ALL', label: `All (${counts.ALL})` },
            { value: 'CRITICAL', label: `Critical (${counts.CRITICAL})` },
            { value: 'WARNING', label: `Warning (${counts.WARNING})` },
            { value: 'INFO', label: `Info (${counts.INFO})` },
          ]}
        />

        <span
          className="hidden sm:inline-block w-px h-5 mx-1"
          style={{ backgroundColor: 'var(--border)' }}
          aria-hidden="true"
        />

        <SlidingTabPill<ModeFilter>
          layoutId="alerts-mode-pill"
          value={modeFilter}
          onChange={setModeFilter}
          options={[
            { value: 'ALL', label: `All (${counts.ALL})` },
            { value: 'OCEAN', label: `Ocean (${counts.OCEAN})` },
            { value: 'AIR', label: `Air (${counts.AIR})` },
            { value: 'ROAD', label: `Road (${counts.ROAD})` },
            { value: 'RAIL', label: `Rail (${counts.RAIL})` },
          ]}
        />

        <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[3px] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={unresolvedOnly}
            onChange={(e) => setUnresolvedOnly(e.target.checked)}
            className="w-3.5 h-3.5 accent-[var(--accent-primary)]"
          />
          <span
            className="font-ui text-[12px] font-medium"
            style={{ color: 'var(--ink-body)' }}
          >
            Unresolved only
          </span>
        </label>

        {/* Search input */}
        <div className="relative ml-auto w-full sm:w-[260px]">
          <Search
            className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--ink-muted)' }}
            aria-hidden="true"
          />
          <input
            value={query}
            onChange={(e) =>
              setQueryOverride({
                forHighlight: highlightShipmentId,
                value: e.target.value,
              })
            }
            placeholder="Filter code / consignment…"
            aria-label="Filter alerts by code or consignment"
            className="w-full rounded-[7px] border pl-8 pr-7 py-1.5 font-ui text-[12px] focus:outline-none focus:border-[var(--accent-primary)]"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
              color: 'var(--ink-loud)',
            }}
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQueryOverride({ forHighlight: highlightShipmentId, value: '' });
                onClearHighlight?.();
              }}
              aria-label="Clear filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              style={{ color: 'var(--ink-muted)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Linked Shipment Banner (from /insights MOD-406) */}
      {highlightShipmentId && (
        <div
          className="px-4 sm:px-6 py-2 border-b flex items-center justify-between gap-2 font-mono text-[11px]"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border)',
            color: 'var(--ink-body)',
          }}
        >
          <span>
            Focused on shipment{' '}
            <strong style={{ color: 'var(--accent-primary)' }}>
              {highlightShipmentId.slice(0, 8).toUpperCase()}
            </strong>
          </span>
          <button
            type="button"
            onClick={() => {
              setQueryOverride(null);
              onClearHighlight?.();
            }}
            className="underline cursor-pointer"
            style={{ color: 'var(--ink-muted)' }}
          >
            Show all
          </button>
        </div>
      )}

      {/* Timeline Spine Feed */}
      {filtered.length === 0 ? (
        <QuietVignette />
      ) : (
        <div className="relative px-4 sm:px-6 pl-9 sm:pl-11 py-5">
          <div
            className="absolute left-5 sm:left-6 top-5 bottom-5 w-px"
            style={{ backgroundColor: 'var(--border-strong)' }}
            aria-hidden="true"
          />
          <div className="flex flex-col gap-4">
            {filtered.map((a) => {
              const bucket = bucketOf(a.severity);
              const lane = laneById.get(a.shipment_id);
              const isOpen = !a.acknowledged_by;
              const isHighlighted =
                Boolean(highlightShipmentId) &&
                a.shipment_id.toLowerCase().startsWith(highlightShipmentId!.toLowerCase());

              return (
                <div key={a.id} className="relative">
                  {/* Spine node */}
                  <span
                    className="absolute -left-[20px] top-4 w-2.5 h-2.5 rounded-full"
                    style={{
                      backgroundColor: BUCKET_COLOR[bucket],
                      outline: '2px solid var(--bg-canvas)',
                    }}
                    aria-hidden="true"
                  />

                  <article
                    className={`rounded-[4px] border p-4 transition-colors ${
                      isHighlighted ? 'drafting-brackets' : ''
                    }`}
                    style={{
                      backgroundColor: 'var(--surface-solid)',
                      borderColor: isHighlighted
                        ? 'var(--accent-primary)'
                        : 'var(--border)',
                      borderLeftWidth: 3,
                      borderLeftColor: BUCKET_COLOR[bucket],
                    }}
                  >
                    {/* Top meta row */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="font-mono text-[12px] font-semibold tabular-nums"
                        style={{ color: 'var(--ink-loud)' }}
                      >
                        {utcClock(a.created_at)}
                      </span>
                      <Tag color={BUCKET_COLOR[bucket]} tinted>
                        {bucket}: {prettyType(a.disruption_type)}
                      </Tag>
                      <span
                        className="px-2 py-0.5 rounded-[3px] border font-mono text-[10px]"
                        style={{
                          color: 'var(--ink-loud)',
                          borderColor: 'var(--border)',
                          backgroundColor: 'var(--bg-subtle)',
                        }}
                      >
                        {String(a.shipment_id).slice(0, 8).toUpperCase()}
                      </span>
                      {lane && (
                        <span
                          className="px-2 py-0.5 rounded-[3px] border font-mono text-[10px]"
                          style={{
                            color: 'var(--ink-body)',
                            borderColor: 'var(--border)',
                            backgroundColor: 'var(--bg-subtle)',
                          }}
                        >
                          {String(lane.mode).toUpperCase()} ·{' '}
                          {String(lane.origin ?? '—').toUpperCase()} →{' '}
                          {String(lane.destination ?? '—').toUpperCase()}
                        </span>
                      )}
                      <ProvenanceChip
                        provenance={a.provenance ?? 'DERIVED'}
                        size="xs"
                      />
                    </div>

                    {/* Title + Description + Action Buttons */}
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 mt-3">
                      <div className="min-w-0 flex-1">
                        <h3
                          className="font-display text-[17px] font-semibold tracking-tight m-0"
                          style={{ color: 'var(--ink-loud)' }}
                        >
                          Incident #DIS-{String(a.disruption_id ?? a.id).slice(0, 5).toUpperCase()}:{' '}
                          {prettyType(a.disruption_type)}
                          {lane
                            ? ` — ${String(lane.origin ?? '—').toUpperCase()} → ${String(lane.destination ?? '—').toUpperCase()}`
                            : ''}
                        </h3>
                        <p
                          className="font-ui text-[13px] leading-relaxed mt-1 mb-0"
                          style={{ color: 'var(--ink-body)' }}
                        >
                          Consignment{' '}
                          <span className="font-mono font-semibold">
                            {String(a.shipment_id).slice(0, 8).toUpperCase()}
                          </span>{' '}
                          ({lane ? `${String(lane.mode).toLowerCase()} lane` : 'mode —'}).{' '}
                          {isOpen
                            ? 'Unacknowledged exception awaiting operator decision.'
                            : 'Acknowledged — monitoring.'}{' '}
                          Exposure{' '}
                          <span
                            className="font-mono font-semibold tabular-nums"
                            style={{
                              color:
                                a.financial_exposure > 0
                                  ? 'var(--status-crimson)'
                                  : 'var(--ink-muted)',
                            }}
                          >
                            {formatInrCompact(usdToInr(a.financial_exposure || 0))}
                          </span>
                          .
                        </p>

                        {/* 6-Cell Telemetry Grid */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-3 max-w-[580px]">
                          <TelemetryCell
                            label="Financial exposure"
                            value={formatInrCompact(usdToInr(a.financial_exposure || 0))}
                            color={
                              a.financial_exposure > 0
                                ? 'var(--status-crimson)'
                                : 'var(--ink-loud)'
                            }
                          />
                          <TelemetryCell
                            label="Severity"
                            value={String(a.severity).charAt(0) + String(a.severity).slice(1).toLowerCase()}
                            color={BUCKET_COLOR[bucket]}
                          />
                          <TelemetryCell
                            label={isOpen ? 'State' : 'Acknowledged by'}
                            value={
                              isOpen
                                ? String(a.status).charAt(0) + String(a.status).slice(1).toLowerCase()
                                : `User ${a.acknowledged_by}`
                            }
                          />
                          <TelemetryCell label="Age" value={ageOf(a.created_at, now).toLowerCase()} />
                          <TelemetryCell
                            label="Consignment"
                            value={String(a.shipment_id).slice(0, 8).toUpperCase()}
                          />
                          <TelemetryCell
                            label="Disruption"
                            value={`DIS-${String(a.disruption_id ?? a.id).slice(0, 5).toUpperCase()}`}
                          />
                        </div>
                      </div>

                      {/* Action stack */}
                      <div className="flex flex-col sm:flex-row lg:flex-col gap-2 flex-shrink-0 lg:w-[196px]">
                        <DraftingButton
                          type="button"
                          variant="rose"
                          onClick={() => onEvaluate?.(a.id)}
                          className="w-full py-2 text-[12px] font-ui font-medium"
                        >
                          Evaluate recovery
                        </DraftingButton>

                        {isOpen ? (
                          <button
                            type="button"
                            onClick={() => void ack(a.id)}
                            disabled={!canMutate || acking === a.id}
                            title={
                              !canMutate
                                ? 'Operator/Admin role required to acknowledge alerts'
                                : 'Acknowledge incident'
                            }
                            className="w-full px-3 py-2 rounded-[6px] border font-ui text-[12px] font-medium transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                            style={{
                              backgroundColor: 'var(--surface-raised)',
                              borderColor: 'var(--border)',
                              color: 'var(--ink-loud)',
                            }}
                          >
                            {acking === a.id ? 'Acknowledging…' : 'Acknowledge'}
                          </button>
                        ) : (
                          <span
                            className="w-full px-3 py-2 rounded-[6px] border font-ui text-[12px] font-medium text-center"
                            style={{
                              color: 'var(--status-jade)',
                              borderColor: 'var(--status-jade)',
                              backgroundColor: 'var(--surface-raised)',
                            }}
                          >
                            ✓ Acknowledged
                          </span>
                        )}

                        {onOpenInspector && (
                          <button
                            type="button"
                            onClick={() => onOpenInspector(a.shipment_id)}
                            className="w-full px-3 py-2 rounded-[6px] border font-ui text-[12px] font-medium cursor-pointer transition-colors hover:border-[var(--border-strong)] hover:text-[var(--ink-loud)]"
                            style={{
                              backgroundColor: 'transparent',
                              borderColor: 'var(--border)',
                              color: 'var(--ink-muted)',
                            }}
                          >
                            View telemetry log
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Footer Strip */}
      <footer
        className="border-t px-4 sm:px-6 md:pr-56 py-3 flex flex-wrap items-center justify-between gap-2"
        style={{
          borderColor: 'var(--border)',
          backgroundColor: 'var(--bg-subtle)',
        }}
      >
        <span
          className="font-ui text-[12px] tabular-nums"
          style={{ color: 'var(--ink-muted)' }}
        >
          Showing {filtered.length} of {alertStats.total || counts.ALL} total (
          {alerts.length} loaded · {alertStats.openCount} open)
        </span>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 rounded-[6px] border px-3 py-1.5 font-ui text-[12px] font-medium cursor-pointer transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
          style={{
            borderColor: 'var(--border)',
            backgroundColor: 'var(--surface-solid)',
            color: 'var(--ink-loud)',
          }}
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Refresh feed</span>
        </button>
      </footer>
    </div>
  );
}
