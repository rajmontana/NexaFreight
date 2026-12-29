'use client';

import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Lock, X, ChevronDown, ChevronUp } from 'lucide-react';
import { formatInr, usdInrRate, usdToInr } from '@/lib/format/inr';
import ProvenanceBadge from './ProvenanceBadge';
import { useAuthStore } from '@/store/useAuthStore';
import { useReducedMotionPref } from '@/hooks/useReducedMotionPref';
import { SPRING_SNAPPY } from '@/components/ui/animate';
import {
  approveAlertOption,
  getAlert,
  getAlertOptions,
  type AlertDetail,
  type RerouteOption,
} from '@/lib/nexafreight';
import type { RerouteOptionsProps } from '@/types/panels';

export type { RerouteOptionsProps };

const fmtRupee = (n: number | null | undefined) =>
  n == null || !Number.isFinite(n) ? '—' : formatInr(usdToInr(n));

const fmtDate = (iso?: string | null) => {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
};

const formatOptionDescription = (description: string) =>
  description.replace(/\+\-/g, '-');

const formatActionLabel = (action: string) => {
  const clean = String(action || '').replaceAll('_', ' ').toLowerCase();
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : '—';
};

export default function RerouteOptions({
  alertId,
  onApproved,
  onClose,
  showMockOutcome = false,
}: RerouteOptionsProps) {
  const { user } = useAuthStore();
  const reduced = useReducedMotionPref();
  const canExecute = user?.role === 'ADMIN' || user?.role === 'OPERATOR';

  const [options, setOptions] = useState<RerouteOption[]>([]);
  const [alert, setAlert] = useState<AlertDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallbackMissing, setFallbackMissing] = useState(false);
  const [approvingKey, setApprovingKey] = useState<string | null>(null);
  const [approvedKey, setApprovedKey] = useState<string | null>(null);
  const [hasDecision, setHasDecision] = useState(false);
  const [showAssumptions, setShowAssumptions] = useState(false);

  useEffect(() => {
    if (!alertId) return;
    let cancelled = false;
    const run = async () => {
      setLoading(true);
      setError(null);
      setApprovedKey(null);
      setHasDecision(false);
      setOptions([]);
      setAlert(null);
      setFallbackMissing(false);
      try {
        const [opts, detail] = await Promise.all([getAlertOptions(alertId), getAlert(alertId)]);
        if (cancelled) return;
        setOptions(opts.options);
        setAlert(detail);
        setFallbackMissing(false);
      } catch (err) {
        if (cancelled) return;
        setFallbackMissing(true);
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    const timer = window.setTimeout(() => {
      void run();
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [alertId]);

  useEffect(() => {
    if (!alertId || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[data-escape-layer="shortcuts"]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [alertId, onClose]);

  const approve = async (targetAlertId: string, option: RerouteOption) => {
    if (!canExecute) return;
    setApprovingKey(option.option_key);
    setError(null);
    try {
      await approveAlertOption(targetAlertId, option.option_key);
      setApprovedKey(option.option_key);
      setHasDecision(true);
      onApproved?.();
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 409) {
        setApprovedKey(option.option_key);
        setHasDecision(true);
        onApproved?.();
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setApprovingKey(null);
    }
  };

  if (!alertId) return null;

  const hasAnyAssumptions = options.some((o) => o.assumptions && o.assumptions.length > 0);

  return (
    <section
      data-escape-layer="reroute"
      aria-label="Reroute options"
      className="w-full min-w-0"
      style={{ color: 'var(--ink-loud)' }}
    >
      {/* Clean Editorial Header */}
      <header className="flex items-start justify-between gap-4 pb-3.5 mb-4 border-b" style={{ borderColor: 'var(--border)' }}>
        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2
              className="font-display text-[19px] font-semibold tracking-[-0.025em] m-0"
              style={{ color: 'var(--ink-loud)' }}
            >
              Reroute options
            </h2>
            <span
              className="font-ui text-[11px] font-medium px-2.5 py-0.5 rounded-full border"
              style={{
                borderColor: 'var(--border)',
                color: 'var(--ink-body)',
                backgroundColor: 'var(--bg-subtle)',
              }}
            >
              3-way comparison
            </span>
            {alert?.severity && (
              <span
                className="font-ui text-[11px] font-medium px-2.5 py-0.5 rounded-full"
                style={{
                  color:
                    alert.severity === 'HIGH' || alert.severity === 'CRITICAL'
                      ? 'var(--status-crimson)'
                      : 'var(--accent-ochre)',
                  backgroundColor:
                    alert.severity === 'HIGH' || alert.severity === 'CRITICAL'
                      ? 'color-mix(in srgb, var(--status-crimson) 12%, transparent)'
                      : 'color-mix(in srgb, var(--accent-ochre) 12%, transparent)',
                }}
              >
                {alert.severity.charAt(0) + alert.severity.slice(1).toLowerCase()} severity
              </span>
            )}
          </div>
          <p
            className="font-ui text-[12px] m-0 leading-relaxed"
            style={{ color: 'var(--ink-muted)' }}
          >
            <span className="font-mono text-[11px]" style={{ color: 'var(--ink-body)' }}>
              #{alertId.slice(0, 8).toUpperCase()}
            </span>
            {alert?.disruption && (
              <>
                {' · '}
                <span className="font-medium" style={{ color: 'var(--ink-body)' }}>
                  {alert.disruption.disruption_type.replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                </span>
                {alert.disruption.description ? ` — ${alert.disruption.description}` : ''}
              </>
            )}
          </p>
          {fallbackMissing && (
            <span className="font-ui text-[12px]" style={{ color: 'var(--status-crimson)' }}>
              Options unavailable — connection degraded: {error}
            </span>
          )}
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reroute options"
            className="p-1.5 rounded-[6px] border border-transparent hover:border-[var(--border)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer shrink-0"
            style={{ color: 'var(--ink-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </header>

      {/* Role-gating notice */}
      {!canExecute && (
        <div
          role="note"
          className="flex items-center gap-2 px-3 py-2 mb-4 rounded-[6px] border font-ui text-[12px]"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border)',
            color: 'var(--ink-body)',
          }}
        >
          <Lock className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--accent-ochre)' }} aria-hidden="true" />
          <span>Operator or Admin role required to execute reroutes.</span>
        </div>
      )}

      {loading && (
        <div className="py-10 text-center font-ui text-[13px]" style={{ color: 'var(--ink-muted)' }}>
          Generating scored recovery options…
        </div>
      )}

      {error && !fallbackMissing && (
        <div
          role="alert"
          className="px-3 py-2 mb-3 rounded-[6px] border font-ui text-[12px]"
          style={{
            backgroundColor: 'var(--accent-rose-fill)',
            borderColor: 'var(--accent-rose-border)',
            color: 'var(--status-crimson)',
          }}
        >
          {error}
        </div>
      )}

      {hasDecision && (
        <div
          role="status"
          className="flex items-center gap-2 px-3.5 py-2.5 mb-4 rounded-[6px] border font-ui text-[12.5px]"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--status-jade) 8%, transparent)',
            borderColor: 'var(--status-jade)',
            color: 'var(--status-jade)',
          }}
        >
          <Check className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
          <span>
            Decision executed{approvedKey ? ` (${approvedKey})` : ''}. Map route updated and audit entry written.
          </span>
        </div>
      )}

      {/* Spacious 3-Column Comparison Grid (LOQ laptop calibrated) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 items-stretch">
        {options.map((opt, idx) => {
          const isExecuted = hasDecision && approvedKey === opt.option_key;
          const isApproving = approvingKey === opt.option_key;
          const disableApprove = !canExecute || approvingKey !== null || hasDecision;

          return (
            <motion.article
              key={opt.option_key}
              initial={reduced ? { opacity: 1 } : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduced ? { duration: 0 } : { ...SPRING_SNAPPY, delay: idx * 0.05 }}
              className="rounded-[10px] border p-4 flex flex-col gap-3 min-w-0 overflow-hidden transition-colors"
              style={{
                backgroundColor: opt.recommended
                  ? 'var(--surface-raised)'
                  : 'var(--surface-solid)',
                borderColor: opt.recommended
                  ? 'var(--accent-primary)'
                  : 'var(--border)',
                boxShadow: opt.recommended ? 'var(--shadow-editorial)' : undefined,
              }}
            >
              {/* Eyebrow & Title (zero collision!) */}
              <div className="flex flex-col gap-1.5 min-w-0">
                <div className="flex items-center justify-between gap-2 min-h-[20px]">
                  <span className="font-ui text-[10.5px] font-medium uppercase tracking-[0.06em]" style={{ color: 'var(--ink-muted)' }}>
                    Option {idx + 1}
                  </span>
                  {opt.recommended && (
                    <span
                      className="px-2 py-0.5 rounded-full font-ui text-[10.5px] font-semibold whitespace-nowrap shrink-0"
                      style={{
                        color: 'var(--status-jade)',
                        backgroundColor: 'color-mix(in srgb, var(--status-jade) 14%, transparent)',
                      }}
                    >
                      Recommended
                    </span>
                  )}
                </div>

                <h3
                  className="font-display text-[14.5px] font-semibold leading-snug tracking-[-0.015em] m-0"
                  style={{
                    color: opt.recommended ? 'var(--accent-primary)' : 'var(--ink-loud)',
                  }}
                >
                  {opt.display_name}
                </h3>

                <div
                  className="font-display text-[20px] xl:text-[22px] font-semibold tabular-nums leading-tight truncate"
                  style={{ color: 'var(--ink-loud)' }}
                  title={fmtRupee(opt.total_impact_usd)}
                >
                  {fmtRupee(opt.total_impact_usd)}
                </div>
              </div>

              <p
                className="font-ui text-[12px] leading-relaxed m-0"
                style={{ color: 'var(--ink-body)' }}
              >
                {formatOptionDescription(opt.description)}
              </p>

              {/* Clean Single-Line Flex Key/Value Metrics */}
              <div
                className="flex flex-col gap-1.5 pt-2.5 border-t font-ui text-[11.5px]"
                style={{ borderColor: 'var(--border)' }}
              >
                {[
                  { label: 'Revised ETA', value: fmtDate(opt.revised_eta), tone: 'var(--ink-loud)' },
                  { label: 'Freight Δ', value: fmtRupee(opt.cost_delta_usd), tone: 'var(--ink-loud)' },
                  {
                    label: 'SLA penalty',
                    value: fmtRupee(opt.sla_penalty_usd),
                    tone: opt.sla_penalty_usd > 0 ? 'var(--status-crimson)' : 'var(--ink-body)',
                  },
                  {
                    label: 'Demurrage',
                    value: fmtRupee(opt.demurrage_usd),
                    tone: opt.demurrage_usd > 0 ? 'var(--status-crimson)' : 'var(--ink-body)',
                  },
                  { label: 'Carbon cost', value: fmtRupee(opt.carbon_cost_usd), tone: 'var(--ink-body)' },
                  {
                    label: 'CO₂ Δ',
                    value: `${opt.co2_delta_kg >= 0 ? '+' : ''}${opt.co2_delta_kg.toLocaleString('en-IN', { maximumFractionDigits: 0 })} kg`,
                    tone:
                      opt.co2_delta_kg < 0
                        ? 'var(--status-jade)'
                        : opt.co2_delta_kg > 0
                          ? 'var(--accent-ochre)'
                          : 'var(--ink-body)',
                  },
                  {
                    label: 'SLA breaches',
                    value: String(opt.sla_breaches),
                    tone: opt.sla_breaches > 0 ? 'var(--status-crimson)' : 'var(--status-jade)',
                  },
                  { label: 'Action', value: formatActionLabel(opt.action), tone: 'var(--ink-body)' },
                ].map((row) => (
                  <div key={row.label} className="flex items-baseline justify-between gap-2 min-w-0">
                    <span className="shrink-0" style={{ color: 'var(--ink-muted)' }}>
                      {row.label}
                    </span>
                    <span
                      className="font-display font-medium tabular-nums text-right truncate"
                      style={{ color: row.tone }}
                    >
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>

              {showAssumptions && opt.assumptions.length > 0 && (
                <ul
                  className="m-0 pl-4 font-ui text-[11px] leading-snug space-y-1 border-t pt-2"
                  style={{
                    borderColor: 'var(--border)',
                    color: 'var(--ink-muted)',
                  }}
                >
                  {opt.assumptions.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              )}

              <footer className="mt-auto pt-2 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <ProvenanceBadge
                    provenance="DERIVED"
                    size="xs"
                    title="Server-computed option slate (never client-supplied costs)"
                  />
                </div>
                <motion.button
                  type="button"
                  whileTap={disableApprove || reduced ? undefined : { scale: 0.98 }}
                  disabled={disableApprove}
                  aria-label={`Approve option ${opt.display_name}`}
                  title={
                    !canExecute
                      ? 'Operator/Admin role required to execute reroutes'
                      : undefined
                  }
                  onClick={() => void approve(alertId, opt)}
                  className="w-full h-9 rounded-[7px] border font-ui text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 transition-opacity cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed hover:opacity-90"
                  style={
                    opt.recommended
                      ? {
                          backgroundColor: 'var(--ink-loud)',
                          borderColor: 'var(--ink-loud)',
                          color: 'var(--surface-solid)',
                        }
                      : {
                          backgroundColor: 'var(--surface-solid)',
                          borderColor: 'var(--border-strong)',
                          color: 'var(--ink-loud)',
                        }
                  }
                >
                  {isExecuted ? (
                    <>
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      Executed
                    </>
                  ) : isApproving ? (
                    'Executing…'
                  ) : (
                    'Approve & Execute'
                  )}
                </motion.button>
              </footer>
            </motion.article>
          );
        })}
      </div>

      {/* Collapsible model assumptions footer keeps cards tight on LOQ screens */}
      {hasAnyAssumptions && !loading && (
        <div className="mt-3 pt-2.5 border-t flex items-center justify-between" style={{ borderColor: 'var(--border)' }}>
          <button
            type="button"
            onClick={() => setShowAssumptions((v) => !v)}
            className="inline-flex items-center gap-1 font-ui text-[11.5px] font-medium cursor-pointer hover:underline"
            style={{ color: 'var(--ink-muted)' }}
          >
            {showAssumptions ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {showAssumptions ? 'Hide pricing assumptions' : 'Show pricing assumptions'}
          </button>
          <span
            className="font-ui text-[11px]"
            style={{ color: 'var(--ink-muted)' }}
            title={`Converted from USD at fx.usd_inr = ${usdInrRate()}`}
          >
            INR basis
          </span>
        </div>
      )}

      {showMockOutcome && (
        <p className="mt-2 font-ui text-[11px]" style={{ color: 'var(--ink-muted)' }}>
          Dev only: approval status is read from the Decision row the executor writes.
        </p>
      )}
    </section>
  );
}
