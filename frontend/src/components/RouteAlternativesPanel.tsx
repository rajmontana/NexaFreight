'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { formatInr, usdToInr } from '@/lib/format/inr';
import ProvenanceBadge from './ProvenanceBadge';
import { apiFetch } from '@/lib/nexafreight/client';
import { NexaHttpError } from '@/lib/nexafreight/errors';
import { mapPlanType, mapPlanResponse, mapPlanError } from '@/lib/alternatives';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface RouteLegKPI {
  sequence: number;
  mode: string;
  from_locode: string;
  to_locode: string;
  from_node_id: number;
  to_node_id: number;
  departure_at: string;
  arrival_at: string;
  transit_h: number;
  cost_usd: number;
  co2_kg: number;
  reliability: number;
  provenance: string;
}

export interface RoutePlanResult {
  plan_id: number | null;
  rank: number;
  recommended: boolean;
  rationale: string;
  priority: string;
  plan_type: string;
  total_cost_usd: number;
  total_time_h: number;
  total_co2_kg: number;
  reliability_score: number;
  risk_index: number;
  score: number;
  provenance: string;
  legs: RouteLegKPI[];
}

export interface RouteAlternativesPanelProps {
  shipmentId: string | null;
  /** Refresh key — increment to re-fetch */
  refreshKey?: number;
  /** Whether to show the plan-type filter tabs */
  showTabs?: boolean;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const MODE_ICON: Record<string, string> = {
  ROAD: '🚛',
  RAIL: '🚂',
  SEA: '🚢',
  AIR: '✈️',
};

const MODE_COLOR: Record<string, string> = {
  ROAD: 'var(--moss-positive)',
  RAIL: 'var(--ink)',
  SEA: 'var(--cobalt)',
  AIR: 'var(--amber-warning)',
};

const PRIORITY_COLOR: Record<string, string> = {
  CRITICAL: 'var(--oxide-risk)',
  EXPRESS: 'var(--amber-warning)',
  STANDARD: 'var(--text-secondary)',
  ECONOMY: 'var(--moss-positive)',
};

function fmtRupee(n: number | null | undefined): string {
  if (n == null) return '—';
  return formatInr(usdToInr(n));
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
  const color = pct >= 80 ? 'var(--moss-positive)' : pct >= 60 ? 'var(--text-secondary)' : 'var(--oxide-risk)';
  const bg = pct >= 80 ? 'rgba(62, 107, 79, 0.1)' : pct >= 60 ? 'var(--bg-subtle)' : 'rgba(180, 69, 47, 0.1)';
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 3,
        fontSize: 10,
        fontWeight: 700,
        fontFamily: 'var(--font-mono)',
        fontVariantNumeric: 'tabular-nums',
        padding: '2px 6px',
        borderRadius: 2,
        background: bg,
        color,
        border: `1px solid ${color}`,
      }}
    >
      {pct}
      <span style={{ fontWeight: 400, opacity: 0.85 }}>score</span>
    </span>
  );
}

function LegTimeline({ legs }: { legs: RouteLegKPI[] }) {
  if (!legs.length) return null;
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 0,
        flexWrap: 'wrap',
        rowGap: 4,
        marginTop: 4,
      }}
    >
      {legs.map((leg, i) => (
        <React.Fragment key={i}>
          {i === 0 && (
            <span
              style={{
                fontSize: 9,
                fontFamily: 'var(--font-mono)',
                color: 'var(--text-secondary)',
                marginRight: 3,
                whiteSpace: 'nowrap',
              }}
            >
              {leg.from_locode || `N${leg.from_node_id}`}
            </span>
          )}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 3,
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border-hairline)',
              borderRadius: 2,
              padding: '1px 5px',
            }}
            title={`${leg.mode}: ${leg.from_locode || leg.from_node_id} → ${leg.to_locode || leg.to_node_id} · ${fmtH(leg.transit_h)} · ${fmtRupee(leg.cost_usd)} · CO₂ ${fmtCO2(leg.co2_kg)}`}
          >
            <span style={{ fontSize: 10 }}>{MODE_ICON[leg.mode] ?? '📦'}</span>
            <span
              style={{
                fontSize: 8.5,
                fontWeight: 700,
                fontFamily: 'var(--font-mono)',
                color: MODE_COLOR[leg.mode] ?? 'var(--ink)',
              }}
            >
              {leg.mode}
            </span>
            <span style={{ fontSize: 8.5, fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums', color: 'var(--text-secondary)' }}>{fmtH(leg.transit_h)}</span>
          </div>
          <span
            style={{
              fontSize: 9,
              fontFamily: 'var(--font-mono)',
              color: 'var(--text-secondary)',
              marginLeft: 3,
              whiteSpace: 'nowrap',
            }}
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
  const priorityColor = PRIORITY_COLOR[plan.priority] ?? 'var(--text-secondary)';
  return (
    <article
      style={{
        border: plan.recommended
          ? '1px solid var(--cobalt)'
          : '1px solid var(--border-hairline)',
        borderRadius: 3,
        padding: '8px 10px',
        background: plan.recommended
          ? 'var(--surface-bright)'
          : 'var(--paper)',
        cursor: 'pointer',
        transition: 'border-color 0.15s ease',
      }}
      onClick={onToggle}
    >
      {/* ── Card header ── */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          flexWrap: 'wrap',
        }}
      >
        <span style={{ fontSize: 11, fontWeight: 700, fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums', color: 'var(--ink)', minWidth: 48 }}>
          #{plan.rank}
          {plan.recommended && (
            <span
              style={{
                marginLeft: 5,
                fontSize: 8.5,
                fontWeight: 700,
                padding: '1px 5px',
                borderRadius: 2,
                background: 'rgba(62, 107, 79, 0.12)',
                border: '1px solid var(--moss-positive)',
                color: 'var(--moss-positive)',
              }}
            >
              REC
            </span>
          )}
        </span>

        {/* Mode chain */}
        <LegTimeline legs={plan.legs} />

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
          <ScoreBadge score={plan.score} />
          <span
            style={{
              fontSize: 9,
              fontFamily: 'var(--font-mono)',
              padding: '1px 5px',
              borderRadius: 2,
              background: 'var(--bg-subtle)',
              color: priorityColor,
              border: '1px solid var(--border-hairline)',
              fontWeight: 600,
            }}
          >
            {plan.priority}
          </span>
        </div>
      </header>

      {/* ── KPI bar ── */}
      <dl
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          gap: '2px 6px',
          fontSize: 10,
          margin: '6px 0 0',
          padding: 0,
        }}
      >
        {[
          { label: 'Cost', value: fmtRupee(plan.total_cost_usd), color: 'var(--ink)' },
          { label: 'Transit', value: fmtH(plan.total_time_h), color: 'var(--text-secondary)' },
          { label: 'CO₂', value: fmtCO2(plan.total_co2_kg), color: 'var(--moss-positive)' },
          { label: 'Reliability', value: fmtPct(plan.reliability_score), color: 'var(--cobalt)' },
        ].map(({ label, value, color }) => (
          <React.Fragment key={label}>
            <dt style={{ color: 'var(--text-secondary)', fontFamily: 'var(--font-ui)' }}>{label}</dt>
            <dd style={{ margin: 0, color, fontWeight: 700, fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}>{value}</dd>
          </React.Fragment>
        ))}
      </dl>

      {/* ── Expanded rationale + leg table ── */}
      {expanded && (
        <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--border-hairline)' }}>
          <p
            style={{
              fontSize: 11,
              fontFamily: 'var(--font-ui)',
              color: 'var(--text-secondary)',
              margin: '0 0 8px',
              lineHeight: 1.5,
            }}
          >
            {plan.rationale}
          </p>

          {/* Leg detail table */}
          <div style={{ overflowX: 'auto' }}>
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: 9.5,
                fontFamily: 'var(--font-mono)',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              <thead>
                <tr style={{ color: 'var(--text-secondary)', background: 'var(--bg-subtle)', borderBottom: '1px solid var(--border-hairline)' }}>
                  {['#', 'Mode', 'From', 'To', 'Depart', 'Arrive', 'h', 'Cost', 'CO₂', 'P(ok)', 'Prov'].map(
                    (h) => (
                      <th key={h} style={{ textAlign: 'left', padding: '4px 4px', fontWeight: 600 }}>
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {plan.legs.map((leg) => (
                  <tr
                    key={leg.sequence}
                    style={{ borderBottom: '1px solid var(--border-hairline)', color: 'var(--ink)' }}
                  >
                    <td style={{ padding: '4px 4px', color: 'var(--text-secondary)' }}>{leg.sequence}</td>
                    <td style={{ padding: '4px 4px' }}>
                      <span style={{ color: MODE_COLOR[leg.mode] ?? 'var(--ink)', fontWeight: 600 }}>
                        {MODE_ICON[leg.mode] ?? ''} {leg.mode}
                      </span>
                    </td>
                    <td style={{ padding: '4px 4px', color: 'var(--ink)', fontWeight: 600 }}>
                      {leg.from_locode || `N${leg.from_node_id}`}
                    </td>
                    <td style={{ padding: '4px 4px', color: 'var(--ink)', fontWeight: 600 }}>
                      {leg.to_locode || `N${leg.to_node_id}`}
                    </td>
                    <td style={{ padding: '4px 4px', color: 'var(--text-secondary)' }}>
                      {new Date(leg.departure_at).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td style={{ padding: '4px 4px', color: 'var(--text-secondary)' }}>
                      {new Date(leg.arrival_at).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td style={{ padding: '4px 4px', color: 'var(--text-secondary)' }}>{fmtH(leg.transit_h)}</td>
                    <td style={{ padding: '4px 4px', color: 'var(--ink)', fontWeight: 600 }}>{fmtRupee(leg.cost_usd)}</td>
                    <td style={{ padding: '4px 4px', color: 'var(--moss-positive)' }}>{fmtCO2(leg.co2_kg)}</td>
                    <td style={{ padding: '4px 4px', color: 'var(--cobalt)' }}>
                      {fmtPct(leg.reliability)}
                    </td>
                    <td style={{ padding: '4px 4px' }}>
                      <ProvenanceBadge
                        provenance={leg.provenance as 'SIMULATED' | 'DERIVED' | 'LIVE' | 'REPLAY' | 'POLICY'}
                        size="xs"
                      />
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

// ─── Main component ───────────────────────────────────────────────────────────

export default function RouteAlternativesPanel({
  shipmentId,
  refreshKey = 0,
  showTabs = false,
}: RouteAlternativesPanelProps) {
  const [plans, setPlans] = useState<RoutePlanResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedRank, setExpandedRank] = useState<number | null>(1);
  const [planTypeFilter, setPlanTypeFilter] = useState<string>('');

  const fetch = useCallback(
    async (id: string) => {
      setLoading(true);
      setError(null);
      try {
        const body = {
          shipment_id: id,
          ...(mapPlanType(planTypeFilter) && { plan_type: mapPlanType(planTypeFilter) })
        };
        const data = await apiFetch<{ routes: RoutePlanResult[] }>('/api/plan', {
          method: 'POST',
          body,
        });
        setPlans(mapPlanResponse(data));
      } catch (err) {
        if (err instanceof NexaHttpError) {
          setError(mapPlanError(err.status, err.message));
        } else {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        setLoading(false);
      }
    },
    [planTypeFilter],
  );

  useEffect(() => {
    if (!shipmentId) {
      setPlans([]);
      return;
    }
    void fetch(shipmentId);
  }, [shipmentId, refreshKey, fetch]);

  if (!shipmentId) return null;

  return (
    <section aria-label="Route alternatives" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          justifyContent: 'space-between',
        }}
      >
        <span style={{ fontSize: 12, fontWeight: 700, fontFamily: 'var(--font-ui)', color: 'var(--ink)' }}>Route Alternatives</span>
        <ProvenanceBadge provenance="DERIVED" size="xs" title="Planner KPIs: DERIVED (computed) or SIMULATED (seeded schedules)" />
      </div>

      {/* Tabs */}
      {showTabs && (
        <div style={{ display: 'flex', gap: 4 }}>
          {['', 'INITIAL', 'ALTERNATIVE', 'RECOVERY'].map((pt) => (
            <button
              key={pt || 'ALL'}
              onClick={() => setPlanTypeFilter(pt)}
              style={{
                fontSize: 9.5,
                fontFamily: 'var(--font-mono)',
                fontWeight: planTypeFilter === pt ? 700 : 500,
                padding: '2px 8px',
                borderRadius: 2,
                background: planTypeFilter === pt ? 'var(--cobalt)' : 'var(--paper)',
                border: planTypeFilter === pt ? '1px solid var(--cobalt)' : '1px solid var(--border-hairline)',
                color: planTypeFilter === pt ? '#FFFFFF' : 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              {pt || 'ALL'}
            </button>
          ))}
        </div>
      )}

      {/* States */}
      {loading && (
        <div
          style={{
            fontSize: 11,
            fontFamily: 'var(--font-mono)',
            color: 'var(--text-secondary)',
            padding: '8px 0',
          }}
        >
          Computing route alternatives…
        </div>
      )}

      {error && !loading && (
        <div role="alert" style={{ fontSize: 11, fontFamily: 'var(--font-ui)', color: 'var(--oxide-risk)' }}>
          {error}
        </div>
      )}

      {!loading && !error && plans.length === 0 && (
        <div style={{ fontSize: 11, fontFamily: 'var(--font-ui)', color: 'var(--text-secondary)', padding: '8px 0' }}>
          No route plans available for this shipment. Use the plan endpoint to generate alternatives.
        </div>
      )}

      {/* Plan cards */}
      {plans.map((plan) => (
        <PlanCard
          key={`${plan.plan_id ?? plan.rank}-${plan.plan_type}`}
          plan={plan}
          expanded={expandedRank === plan.rank}
          onToggle={() => setExpandedRank((prev) => (prev === plan.rank ? null : plan.rank))}
        />
      ))}
    </section>
  );
}
