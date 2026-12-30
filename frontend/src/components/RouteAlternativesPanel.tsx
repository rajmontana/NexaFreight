'use client';

import React, { useCallback, useEffect, useId, useState } from 'react';
import { Ship, Plane, Truck, Train, Package, ChevronDown, ChevronUp, RefreshCw, Lock } from 'lucide-react';
import { formatInr, usdToInr } from '@/lib/format/inr';
import ProvenanceBadge from './ProvenanceBadge';
import { SlidingTabPill } from '@/components/ui/animate';
import { apiFetch } from '@/lib/nexafreight/client';
import { NexaHttpError } from '@/lib/nexafreight/errors';
import { mapPlanType, mapPlanResponse, mapPlanError } from '@/lib/alternatives';
import { authStore } from '@/store/useAuthStore';
import type { RouteLegKPI, RoutePlanResult } from '@/types/panels';

export type { RouteLegKPI, RoutePlanResult };

export interface RouteAlternativesPanelProps {
  shipmentId: string | null;
  /** Refresh key — increment to re-fetch */
  refreshKey?: number;
  /** Whether to show the plan-type filter tabs */
  showTabs?: boolean;
  /** Signed-in user role — POST /api/plan requires ADMIN or OPERATOR. */
  viewerRole?: string;
}

type PlanTabValue = 'ALL' | 'INITIAL' | 'ALTERNATIVE' | 'RECOVERY';

const PLAN_TABS: { value: PlanTabValue; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'INITIAL', label: 'Initial' },
  { value: 'ALTERNATIVE', label: 'Alternative' },
  { value: 'RECOVERY', label: 'Recovery' },
];

const MODE_COLOR: Record<string, string> = {
  ROAD: 'var(--status-jade)',
  RAIL: 'var(--ink-loud)',
  SEA: 'var(--accent-primary)',
  AIR: 'var(--accent-ochre)',
};

const PRIORITY_COLOR: Record<string, string> = {
  CRITICAL: 'var(--status-crimson)',
  EXPRESS: 'var(--accent-ochre)',
  STANDARD: 'var(--ink-muted)',
  ECONOMY: 'var(--status-jade)',
};

function ModeGlyph({ mode, className = 'w-3 h-3' }: { mode: string; className?: string }) {
  const m = String(mode || '').toUpperCase();
  if (m === 'SEA' || m === 'VESSEL') return <Ship className={className} />;
  if (m === 'AIR' || m === 'FLIGHT') return <Plane className={className} />;
  if (m === 'ROAD' || m === 'TRUCK') return <Truck className={className} />;
  if (m === 'RAIL' || m === 'TRAIN') return <Train className={className} />;
  return <Package className={className} />;
}

function fmtRupee(n: number | null | undefined): string {
  if (n == null) return '—';
  return formatInr(usdToInr(n));
}

export function formatRationaleInr(plan: Pick<RoutePlanResult, 'rationale' | 'total_cost_usd'>): string {
  const raw = String(plan.rationale || '').trim();
  if (!raw || plan.total_cost_usd == null || !Number.isFinite(plan.total_cost_usd)) return raw;
  return raw.replace(/Cost\s*([₹$])\s*([\d,]+(?:\.\d+)?)/, (match, symbol: string, numStr: string) => {
    const parsed = Number(numStr.replaceAll(',', ''));
    if (!Number.isFinite(parsed)) return match;
    // Backend planner.py formats total_cost_usd with "₹" without FX conversion.
    const looksLikeUsd =
      symbol === '$' || Math.abs(parsed - plan.total_cost_usd) <= Math.max(2, plan.total_cost_usd * 0.01);
    return looksLikeUsd ? `Cost ${fmtRupee(plan.total_cost_usd)}` : match;
  });
}

function fmtH(h: number): string {
  const d = Math.floor(h / 24);
  const r = Math.round(h % 24);
  return d > 0 ? `${d}d ${r}h` : `${r}h`;
}

function fmtCO2(kg: number): string {
  return kg >= 1000 ? `${(kg / 1000).toFixed(1)} t` : `${Math.round(kg)} kg`;
}

function fmtPct(v: number): string {
  return `${Math.round(v * 100)}%`;
}

function ScoreBadge({ score }: { score: number }) {
  const pct = Math.round(score * 100);
  const color =
    pct >= 80
      ? 'var(--status-jade)'
      : pct >= 60
        ? 'var(--ink-muted)'
        : 'var(--status-crimson)';

  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-ui text-[10.5px] font-semibold tabular-nums"
      style={{
        color,
        borderColor: color,
        backgroundColor: 'var(--bg-subtle)',
      }}
    >
      {pct}
      <span className="font-normal opacity-80">score</span>
    </span>
  );
}

function LegTimeline({ legs }: { legs: RouteLegKPI[] }) {
  if (!legs.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-y-1 gap-x-1 mt-1">
      {legs.map((leg, i) => (
        <React.Fragment key={`${leg.sequence}-${i}`}>
          {i === 0 && (
            <span
              className="font-mono text-[9.5px] whitespace-nowrap"
              style={{ color: 'var(--ink-muted)' }}
            >
              {leg.from_locode || `N${leg.from_node_id}`}
            </span>
          )}
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[3px] border font-mono text-[9px]"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border)',
              color: MODE_COLOR[leg.mode] ?? 'var(--ink-loud)',
            }}
            title={`${leg.mode}: ${leg.from_locode || leg.from_node_id} → ${leg.to_locode || leg.to_node_id} · ${fmtH(leg.transit_h)} · ${fmtRupee(leg.cost_usd)} · CO₂ ${fmtCO2(leg.co2_kg)}`}
          >
            <ModeGlyph mode={leg.mode} className="w-2.5 h-2.5" />
            <span className="font-semibold">{leg.mode}</span>
            <span className="tabular-nums" style={{ color: 'var(--ink-muted)' }}>
              {fmtH(leg.transit_h)}
            </span>
          </span>
          <span
            className="font-mono text-[9.5px] whitespace-nowrap"
            style={{ color: 'var(--ink-muted)' }}
          >
            {leg.to_locode || `N${leg.to_node_id}`}
          </span>
        </React.Fragment>
      ))}
    </div>
  );
}

function PlanCard({
  plan,
  expanded,
  onToggle,
}: {
  plan: RoutePlanResult;
  expanded: boolean;
  onToggle: () => void;
}) {
  const priorityColor = PRIORITY_COLOR[plan.priority] ?? 'var(--ink-muted)';

  return (
    <article
      className="rounded-[4px] border p-2.5 transition-colors cursor-pointer"
      style={{
        backgroundColor: plan.recommended ? 'var(--surface-raised)' : 'var(--surface-solid)',
        borderColor: plan.recommended ? 'var(--accent-primary)' : 'var(--border)',
      }}
      onClick={onToggle}
    >
      {/* Header */}
      <header className="flex flex-wrap items-center gap-2">
        <span
          className="font-mono text-[11px] font-semibold tabular-nums inline-flex items-center gap-1.5"
          style={{ color: 'var(--ink-loud)' }}
        >
          #{plan.rank}
          {plan.recommended && (
            <span
              className="text-[9px] font-semibold px-1.5 py-0.5 rounded-[3px] border"
              style={{
                borderColor: 'var(--status-jade)',
                color: 'var(--status-jade)',
                backgroundColor: 'color-mix(in srgb, var(--status-jade) 10%, transparent)',
              }}
            >
              REC
            </span>
          )}
        </span>

        <div className="ml-auto flex items-center gap-1.5">
          <ScoreBadge score={plan.score} />
          <span
            className="font-mono text-[9px] font-semibold px-1.5 py-0.5 rounded-[3px] border"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border)',
              color: priorityColor,
            }}
          >
            {plan.priority}
          </span>
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5" style={{ color: 'var(--ink-muted)' }} />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" style={{ color: 'var(--ink-muted)' }} />
          )}
        </div>
      </header>

      <LegTimeline legs={plan.legs} />

      {/* KPI Strip */}
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1.5 mt-2 pt-2 border-t text-[10px]" style={{ borderColor: 'var(--border)' }}>
        {[
          { label: 'Cost', value: fmtRupee(plan.total_cost_usd), color: 'var(--ink-loud)' },
          { label: 'Transit', value: fmtH(plan.total_time_h), color: 'var(--ink-body)' },
          { label: 'CO₂', value: fmtCO2(plan.total_co2_kg), color: 'var(--status-jade)' },
          { label: 'Reliability', value: fmtPct(plan.reliability_score), color: 'var(--accent-primary)' },
        ].map(({ label, value, color }) => (
          <div key={label} className="min-w-0">
            <dt className="font-ui text-[9.5px]" style={{ color: 'var(--ink-muted)' }}>
              {label}
            </dt>
            <dd
              className="m-0 font-display text-[12px] font-semibold tabular-nums truncate"
              style={{ color }}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>

      {/* Expandable Rationale & Leg Detail Table */}
      {expanded && (
        <div
          className="mt-2.5 pt-2.5 border-t"
          style={{ borderColor: 'var(--border)' }}
          onClick={(e) => e.stopPropagation()}
        >
          <p
            className="font-ui text-[11px] leading-relaxed mb-2.5"
            style={{ color: 'var(--ink-body)' }}
          >
            {formatRationaleInr(plan)}
          </p>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-[10px] tabular-nums">
              <thead>
                <tr
                  className="border-b text-left"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: 'var(--border)',
                    color: 'var(--ink-muted)',
                  }}
                >
                  {['#', 'Mode', 'From', 'To', 'Depart', 'Arrive', 'h', 'Cost', 'CO₂', 'P(ok)', 'Prov'].map(
                    (h) => (
                      <th key={h} className="py-1.5 px-1.5 font-semibold whitespace-nowrap">
                        {h}
                      </th>
                    )
                  )}
                </tr>
              </thead>
              <tbody>
                {plan.legs.map((leg) => (
                  <tr
                    key={leg.sequence}
                    className="border-b"
                    style={{ borderColor: 'var(--border)', color: 'var(--ink-loud)' }}
                  >
                    <td className="py-1.5 px-1.5" style={{ color: 'var(--ink-muted)' }}>
                      {leg.sequence}
                    </td>
                    <td className="py-1.5 px-1.5 whitespace-nowrap">
                      <span
                        className="inline-flex items-center gap-1 font-semibold"
                        style={{ color: MODE_COLOR[leg.mode] ?? 'var(--ink-loud)' }}
                      >
                        <ModeGlyph mode={leg.mode} className="w-2.5 h-2.5" />
                        <span>{leg.mode}</span>
                      </span>
                    </td>
                    <td className="py-1.5 px-1.5 font-semibold whitespace-nowrap">
                      {leg.from_locode || `N${leg.from_node_id}`}
                    </td>
                    <td className="py-1.5 px-1.5 font-semibold whitespace-nowrap">
                      {leg.to_locode || `N${leg.to_node_id}`}
                    </td>
                    <td className="py-1.5 px-1.5 whitespace-nowrap" style={{ color: 'var(--ink-muted)' }}>
                      {new Date(leg.departure_at).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-1.5 px-1.5 whitespace-nowrap" style={{ color: 'var(--ink-muted)' }}>
                      {new Date(leg.arrival_at).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-1.5 px-1.5 whitespace-nowrap" style={{ color: 'var(--ink-body)' }}>
                      {fmtH(leg.transit_h)}
                    </td>
                    <td className="py-1.5 px-1.5 font-semibold whitespace-nowrap">
                      {fmtRupee(leg.cost_usd)}
                    </td>
                    <td className="py-1.5 px-1.5 whitespace-nowrap" style={{ color: 'var(--status-jade)' }}>
                      {fmtCO2(leg.co2_kg)}
                    </td>
                    <td className="py-1.5 px-1.5 whitespace-nowrap" style={{ color: 'var(--accent-primary)' }}>
                      {fmtPct(leg.reliability)}
                    </td>
                    <td className="py-1.5 px-1.5 whitespace-nowrap">
                      <ProvenanceBadge provenance={leg.provenance} size="xs" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </article>
  );
}

export async function requestRoutePlans(
  id: string,
  planTypeFilter: PlanTabValue,
  canPlan: boolean,
  forceCompute = false
): Promise<RoutePlanResult[]> {
  const mappedType = mapPlanType(planTypeFilter === 'ALL' ? '' : planTypeFilter);
  if (forceCompute && canPlan) {
    const body = {
      shipment_id: id,
      ...(mappedType ? { plan_type: mappedType } : {}),
    };
    const data = await apiFetch<{ routes: RoutePlanResult[] }>('/api/plan', {
      method: 'POST',
      body,
    });
    return mapPlanResponse(data);
  }
  const data = await apiFetch<{ routes: RoutePlanResult[] }>('/api/plan', {
    method: 'GET',
    params: {
      shipment_id: id,
      ...(mappedType ? { plan_type: mappedType } : {}),
    },
  });
  return mapPlanResponse(data);
}

export default function RouteAlternativesPanel({
  shipmentId,
  refreshKey = 0,
  showTabs = false,
  viewerRole,
}: RouteAlternativesPanelProps) {
  const reactId = useId();
  const [plansState, setPlansState] = useState<{
    shipmentId: string;
    plans: RoutePlanResult[];
    error: string | null;
  } | null>(null);
  const [manualLoading, setManualLoading] = useState(false);
  const [settledRequestKey, setSettledRequestKey] = useState<string | null>(null);
  const [expandedRank, setExpandedRank] = useState<number | null>(1);
  const [planTypeFilter, setPlanTypeFilter] = useState<PlanTabValue>('ALL');

  const effectiveRole = String(viewerRole ?? authStore.user?.role ?? 'VIEWER').toUpperCase();
  const canPlan = effectiveRole === 'ADMIN' || effectiveRole === 'OPERATOR';

  const requestKey = shipmentId
    ? `${shipmentId}|${refreshKey}|${planTypeFilter}`
    : null;
  const loading = manualLoading || Boolean(requestKey && settledRequestKey !== requestKey);
  const plans = shipmentId && plansState?.shipmentId === shipmentId ? plansState.plans : [];
  const error = shipmentId && plansState?.shipmentId === shipmentId ? plansState.error : null;

  const fetchPlans = useCallback(
    async (id: string, forceCompute = false) => {
      setManualLoading(true);
      try {
        const mapped = await requestRoutePlans(id, planTypeFilter, canPlan, forceCompute);
        setPlansState({ shipmentId: id, plans: mapped, error: null });
      } catch (err) {
        const msg =
          err instanceof NexaHttpError
            ? mapPlanError(err.status, err.message)
            : err instanceof Error
              ? err.message
              : String(err);
        setPlansState((prev) => ({
          shipmentId: id,
          plans: prev?.shipmentId === id ? prev.plans : [],
          error: msg,
        }));
      } finally {
        setManualLoading(false);
      }
    },
    [planTypeFilter, canPlan]
  );

  useEffect(() => {
    if (!shipmentId || !requestKey) return;

    let cancelled = false;
    requestRoutePlans(shipmentId, planTypeFilter, canPlan, false)
      .then((mapped) => {
        if (!cancelled) {
          setPlansState({ shipmentId, plans: mapped, error: null });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const msg =
            err instanceof NexaHttpError
              ? mapPlanError(err.status, err.message)
              : err instanceof Error
                ? err.message
                : String(err);
          setPlansState((prev) => ({
            shipmentId,
            plans: prev?.shipmentId === shipmentId ? prev.plans : [],
            error: msg,
          }));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setSettledRequestKey(requestKey);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [shipmentId, requestKey, planTypeFilter, canPlan]);

  if (!shipmentId) return null;

  return (
    <section aria-label="Route alternatives" className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-ui text-[12px] font-semibold" style={{ color: 'var(--ink-loud)' }}>
            Route Alternatives
          </span>
          <ProvenanceBadge
            provenance="DERIVED"
            size="xs"
            title="Planner KPIs: DERIVED (computed) or SIMULATED (seeded schedules)"
          />
        </div>
        <button
          type="button"
          onClick={() => shipmentId && void fetchPlans(shipmentId, true)}
          disabled={!canPlan || loading}
          title={
            canPlan
              ? 'Recompute route alternatives (POST /api/plan)'
              : mapPlanError(403, 'Operator or Admin role required')
          }
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] border font-ui text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          style={{
            backgroundColor: 'var(--surface-solid)',
            borderColor: 'var(--border)',
            color: canPlan ? 'var(--accent-primary)' : 'var(--ink-muted)',
          }}
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>Plan</span>
        </button>
      </div>

      {!canPlan && (
        <div
          role="note"
          className="flex items-start gap-2 px-2.5 py-2 rounded-[4px] border font-ui text-[11px]"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border)',
            color: 'var(--ink-muted)',
          }}
        >
          <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color: 'var(--accent-ochre)' }} />
          <span>
            Read-only persisted plans. {mapPlanError(403, 'Operator or Admin role required')}
          </span>
        </div>
      )}

      {showTabs && (
        <div className="overflow-x-auto no-scrollbar">
          <SlidingTabPill<PlanTabValue>
            options={PLAN_TABS}
            value={planTypeFilter}
            onChange={(next) => setPlanTypeFilter(next)}
            layoutId={`route-alt-tabs-${reactId}`}
            size="sm"
          />
        </div>
      )}

      {loading && (
        <div className="font-mono text-[11px] py-2" style={{ color: 'var(--ink-muted)' }}>
          {manualLoading ? 'Computing route alternatives…' : 'Loading route alternatives…'}
        </div>
      )}

      {error && !loading && (
        <div
          role="alert"
          className="px-3 py-2 rounded-[4px] border font-ui text-[11px]"
          style={{
            borderColor: 'var(--status-crimson)',
            color: 'var(--status-crimson)',
            backgroundColor: 'color-mix(in srgb, var(--status-crimson) 6%, transparent)',
          }}
        >
          {error}
        </div>
      )}

      {!loading && !error && plans.length === 0 && (
        <div className="font-ui text-[11px] py-2" style={{ color: 'var(--ink-muted)' }}>
          No route plans available for this shipment.
        </div>
      )}

      <div className="flex flex-col gap-2">
        {plans.map((plan) => (
          <PlanCard
            key={`${plan.plan_id ?? plan.rank}-${plan.plan_type}`}
            plan={plan}
            expanded={expandedRank === plan.rank}
            onToggle={() => setExpandedRank((prev) => (prev === plan.rank ? null : plan.rank))}
          />
        ))}
      </div>
    </section>
  );
}
