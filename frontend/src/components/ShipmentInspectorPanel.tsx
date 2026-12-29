'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { X, ArrowRight } from 'lucide-react';
import {
  askCopilot as askCopilotApi,
  getAlerts,
  getShipmentFinancials,
  getShipmentPrediction,
  nexaClient,
  NexaHttpError,
  type Alert,
  type CopilotAskResponse,
  type ShipmentDetail,
  type ShipmentFinancialsResponse,
  type ShipmentPredictResponse,
} from '@/lib/nexafreight';
import { formatInr, usdToInr } from '@/lib/format/inr';
import type { ShipmentInspectorPanelProps } from '@/types/panels';
import { AnimatedSheet } from '@/components/ui/animate';
import DossierHeaderCards, { buildDossierCards } from '@/components/DossierHeaderCards';
import CopilotVerdictCard from '@/components/CopilotVerdictCard';
import ProvenanceBadge, { ProvenanceChip } from './ProvenanceBadge';
import RouteAlternativesPanel from './RouteAlternativesPanel';
import ShipmentMilestoneTracker from './ShipmentMilestoneTracker';

const fmtRupee = (n: number | null | undefined) =>
  n == null ? '—' : formatInr(usdToInr(n));

const COPILOT_PLACEHOLDER =
  'Why was this shipment rerouted? · Are we on time for SLA?';

export default function ShipmentInspectorPanel({
  shipmentId,
  onClose,
  refreshKey = 0,
  viewerRole = 'VIEWER',
}: ShipmentInspectorPanelProps) {
  const normalizedRole = String(viewerRole || 'VIEWER').toUpperCase();
  const canSeeFinancials = normalizedRole === 'ADMIN' || normalizedRole === 'OPERATOR';
  const requestKey = shipmentId ? `${shipmentId}|${refreshKey}` : null;
  const finKey = requestKey && canSeeFinancials ? `${requestKey}|${canSeeFinancials}` : null;

  const [detailState, setDetailState] = useState<{
    key: string;
    forId: string;
    shipment: ShipmentDetail | null;
    error: string | null;
  } | null>(null);
  const [alertsState, setAlertsState] = useState<{
    forId: string;
    items: Alert[];
  } | null>(null);
  const [predictionState, setPredictionState] = useState<{
    forId: string;
    data: ShipmentPredictResponse | null;
  } | null>(null);
  const [financialsState, setFinancialsState] = useState<{
    key: string;
    forId: string;
    data: ShipmentFinancialsResponse | null;
    denied: boolean;
  } | null>(null);

  const [copilotQuestion, setCopilotQuestion] = useState('');
  const [copilotAnswerState, setCopilotAnswerState] = useState<{
    forId: string;
    data: CopilotAskResponse;
  } | null>(null);
  const [copilotBusy, setCopilotBusy] = useState(false);
  const [copilotErrorState, setCopilotErrorState] = useState<{
    forId: string;
    message: string;
  } | null>(null);

  const loading = Boolean(requestKey && detailState?.key !== requestKey);
  const shipment = shipmentId && detailState?.forId === shipmentId ? detailState.shipment : null;
  const error = requestKey && detailState?.key === requestKey ? detailState.error : null;
  const alerts = shipmentId && alertsState?.forId === shipmentId ? alertsState.items : [];
  const prediction =
    shipmentId && predictionState?.forId === shipmentId ? predictionState.data : null;
  const financials =
    shipmentId && canSeeFinancials && financialsState?.forId === shipmentId
      ? financialsState.data
      : null;
  const financialsDenied =
    !canSeeFinancials ||
    Boolean(finKey && financialsState?.key === finKey && financialsState.denied);
  const copilotAnswer =
    shipmentId && copilotAnswerState?.forId === shipmentId ? copilotAnswerState.data : null;
  const copilotError =
    shipmentId && copilotErrorState?.forId === shipmentId ? copilotErrorState.message : null;

  useEffect(() => {
    if (!shipmentId || !requestKey) return;

    let cancelled = false;

    nexaClient
      .getShipmentDetail(shipmentId)
      .then((data) => {
        if (!cancelled) {
          setDetailState({
            key: requestKey,
            forId: shipmentId,
            shipment: data as ShipmentDetail,
            error: null,
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDetailState((prev) => ({
            key: requestKey,
            forId: shipmentId,
            shipment: prev?.forId === shipmentId ? prev.shipment : null,
            error: err?.message ?? 'Failed to load shipment',
          }));
        }
      });

    getAlerts()
      .then((data) => {
        if (!cancelled) {
          setAlertsState({
            forId: shipmentId,
            items: data.alerts.filter((a) => a.shipment_id === shipmentId),
          });
        }
      })
      .catch(() => undefined);

    getShipmentPrediction(shipmentId)
      .then((p) => {
        if (!cancelled) {
          setPredictionState({ forId: shipmentId, data: p });
        }
      })
      .catch(() => undefined);

    if (canSeeFinancials && finKey) {
      getShipmentFinancials(shipmentId)
        .then((f) => {
          if (!cancelled) {
            setFinancialsState({ key: finKey, forId: shipmentId, data: f, denied: false });
          }
        })
        .catch((err) => {
          if (!cancelled && err instanceof NexaHttpError && err.status === 403) {
            setFinancialsState({ key: finKey, forId: shipmentId, data: null, denied: true });
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [shipmentId, requestKey, finKey, canSeeFinancials]);

  const askCopilot = useCallback(async () => {
    const question = copilotQuestion.trim();
    if (!shipmentId || !question) return;
    setCopilotBusy(true);
    setCopilotErrorState(null);
    try {
      const res = await askCopilotApi(shipmentId, question);
      setCopilotAnswerState({ forId: shipmentId, data: res });
    } catch (err) {
      setCopilotErrorState({
        forId: shipmentId,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCopilotBusy(false);
    }
  }, [shipmentId, copilotQuestion]);

  // Auto-close ONLY when pathname genuinely changes (never on un-memoized onClose identity — SPEC §5.2)
  const pathname = usePathname();
  const prevPathnameRef = useRef(pathname);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (prevPathnameRef.current !== pathname) {
      prevPathnameRef.current = pathname;
      onCloseRef.current();
    }
  }, [pathname]);

  // Escape closes inspector when open (respects already-prevented higher-priority dialogs)
  useEffect(() => {
    if (!shipmentId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shipmentId]);

  const refLabel = shipment?.reference ?? (shipmentId ? `NF-${shipmentId.slice(0, 8).toUpperCase()}` : '');

  return (
    <AnimatedSheet
      open={Boolean(shipmentId)}
      onClose={onClose}
      side="right"
      widthClassName="w-full max-w-[360px] sm:w-[360px]"
      ariaLabel="Shipment Peek Drawer"
      zIndexClassName="z-[1070]"
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-4 py-3 border-b shrink-0"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <h2
            className="font-display text-[13.5px] font-semibold truncate"
            style={{ color: 'var(--ink-loud)' }}
          >
            Shipment dossier
          </h2>
          <ProvenanceChip provenance={shipment?.provenance || 'DERIVED'} size="xs" />
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-[4px] border border-transparent hover:border-[var(--border)] transition-colors cursor-pointer"
          aria-label="Close inspector"
          style={{ color: 'var(--ink-muted)' }}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 pb-24 space-y-4 select-text">
        {loading && (
          <p className="font-ui text-[12px]" style={{ color: 'var(--ink-muted)' }}>
            Loading shipment telemetry…
          </p>
        )}

        {error && (
          <p className="font-ui text-[12px]" style={{ color: 'var(--status-crimson)' }}>
            {error}
          </p>
        )}

        {shipment && shipmentId && (
          <>
            {/* Explicit Full Dossier Link */}
            <Link
              href={`/shipments/${shipmentId}`}
              className="w-full inline-flex items-center justify-between px-3 py-2 rounded-[6px] border font-ui text-[12px] font-medium transition-colors drafting-brackets"
              style={{
                backgroundColor: 'var(--accent-rose-fill)',
                borderColor: 'var(--accent-rose-border)',
                color: 'var(--ink-loud)',
              }}
            >
              <span>Open full dossier</span>
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                <span>{refLabel}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </Link>

            {/* 4-Card Summary */}
            <DossierHeaderCards
              cards={buildDossierCards({
                origin: shipment.origin,
                destination: shipment.dest ?? shipment.destination,
                status: shipment.status,
                slaDeadline:
                  shipment.strictest_sla_deadline ??
                  (shipment as { sla_deadline?: string }).sla_deadline ??
                  shipment.orders?.[0]?.sla_deadline ??
                  null,
                slaStatus:
                  shipment.orders?.[0]?.sla_status ??
                  (shipment as { sla_status?: string }).sla_status ??
                  (shipment.status === 'DELAYED' ? 'LATE' : 'ON_TIME'),
                exposureUsd: financials
                  ? (financials.pnl?.sla_penalty_usd || 0) + (financials.pnl?.demurrage_usd || 0)
                  : null,
                co2Kg:
                  shipment.legs?.reduce((sum, leg) => sum + (leg.co2_kg || 0), 0) ||
                  (shipment as { kg_co2?: number }).kg_co2 ||
                  null,
                containers: shipment.container_count ?? null,
              })}
            />

            {/* Metadata Strip */}
            <div
              className="grid grid-cols-3 gap-2 px-3 py-2 rounded-[6px] border font-ui text-[12px]"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                borderColor: 'var(--border)',
              }}
            >
              <div>
                <p className="text-[10.5px]" style={{ color: 'var(--ink-muted)' }}>
                  Mode
                </p>
                <p className="font-semibold" style={{ color: 'var(--ink-loud)' }}>
                  {String(shipment.mode || '').charAt(0) + String(shipment.mode || '').slice(1).toLowerCase()}
                </p>
              </div>
              <div>
                <p className="text-[10.5px]" style={{ color: 'var(--ink-muted)' }}>
                  Status
                </p>
                <p className="font-semibold" style={{ color: 'var(--ink-loud)' }}>
                  {String(shipment.status || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                </p>
              </div>
              <div>
                <p className="text-[10.5px]" style={{ color: 'var(--ink-muted)' }}>
                  Containers
                </p>
                <p className="font-display font-semibold tabular-nums" style={{ color: 'var(--ink-loud)' }}>
                  {shipment.container_count ?? '—'}
                </p>
              </div>
            </div>

            {/* Alerts */}
            <section aria-label="Alerts">
              <p
                className="font-ui text-[11.5px] font-semibold mb-1.5 tabular-nums"
                style={{ color: 'var(--ink-muted)' }}
              >
                Alerts ({alerts.length})
              </p>
              {alerts.length === 0 ? (
                <p className="font-ui text-[12px]" style={{ color: 'var(--ink-muted)' }}>
                  No alerts attached to this shipment.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {alerts.map((a) => (
                    <li
                      key={a.id}
                      className="flex items-center gap-2 text-[11px] rounded-[4px] px-2.5 py-1.5 border"
                      style={{
                        borderColor: 'var(--border)',
                        backgroundColor: 'var(--surface-solid)',
                      }}
                    >
                      <span
                        className="font-mono text-[9.5px] font-semibold px-1.5 py-0.5 rounded-[3px] border"
                        style={{
                          color:
                            a.severity === 'CRITICAL' || a.severity === 'HIGH'
                              ? 'var(--status-crimson)'
                              : 'var(--accent-ochre)',
                          borderColor: 'var(--border)',
                          backgroundColor: 'var(--bg-subtle)',
                        }}
                      >
                        {a.severity}
                      </span>
                      <span className="font-mono text-[10px]" style={{ color: 'var(--ink-muted)' }}>
                        {a.status}
                      </span>
                      <span
                        className="ml-auto font-mono text-[11px] font-semibold tabular-nums"
                        style={{ color: 'var(--ink-loud)' }}
                      >
                        {fmtRupee(a.financial_exposure)}
                      </span>
                      <ProvenanceBadge provenance={a.provenance} size="xs" />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* ML Prediction */}
            <section aria-label="Delay prediction">
              <p
                className="font-ui text-[11.5px] font-semibold mb-1.5 cursor-help"
                style={{ color: 'var(--ink-muted)' }}
                title="Service-level empirical bands from synthetic DataCo delays. Mode (SEA/RAIL/AIR) acts as a proxy for DataCo customer shipping class."
              >
                SLA risk &amp; delay estimate
              </p>
              {prediction ? (
                <div
                  className="text-[12px] space-y-1.5 rounded-[4px] p-2.5 border"
                  style={{
                    borderColor: 'var(--border)',
                    backgroundColor: 'var(--surface-solid)',
                  }}
                >
                  <div className="flex justify-between items-center">
                    <span className="font-ui" style={{ color: 'var(--ink-muted)' }}>
                      P50 delay
                    </span>
                    <div className="flex items-center gap-2">
                      <ProvenanceChip provenance={prediction.provenance} size="xs" />
                      <span
                        className="font-mono font-semibold tabular-nums"
                        style={{ color: 'var(--ink-loud)' }}
                      >
                        {prediction.delay_p50_hours.toFixed(1)} h
                      </span>
                    </div>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="font-ui" style={{ color: 'var(--ink-muted)' }}>
                      SLA risk
                    </span>
                    <span
                      className="font-mono text-[11px] font-semibold"
                      style={{
                        color:
                          prediction.sla_risk_level === 'BREACH'
                            ? 'var(--status-crimson)'
                            : prediction.sla_risk_level === 'HIGH'
                              ? 'var(--accent-ochre)'
                              : 'var(--status-jade)',
                      }}
                    >
                      {prediction.sla_risk_level}
                    </span>
                  </div>
                  {prediction.model_version && (
                    <div className="flex justify-end text-[10px] font-mono" style={{ color: 'var(--ink-muted)' }}>
                      v{prediction.model_version}
                    </div>
                  )}
                </div>
              ) : (
                <p className="font-ui text-[12px]" style={{ color: 'var(--ink-muted)' }}>
                  Prediction unavailable (model offline).
                </p>
              )}
            </section>

            {/* Financials (ADMIN / OPERATOR only) */}
            <section aria-label="Financials">
              <p
                className="font-ui text-[11.5px] font-semibold mb-1.5"
                style={{ color: 'var(--ink-muted)' }}
              >
                Financials
              </p>
              {!canSeeFinancials || financialsDenied ? (
                <p className="font-ui text-[12px]" style={{ color: 'var(--ink-muted)' }}>
                  Financial detail requires an operator role.
                </p>
              ) : financials ? (
                <div
                  className="text-[12px] space-y-1.5 rounded-[4px] p-2.5 border"
                  style={{
                    borderColor: 'var(--border)',
                    backgroundColor: 'var(--surface-solid)',
                  }}
                >
                  {[
                    { label: 'Revenue', val: fmtRupee(financials.pnl.revenue_usd) },
                    { label: 'Shipping', val: fmtRupee(financials.pnl.shipping_cost_usd) },
                    { label: 'Freight', val: fmtRupee(financials.pnl.freight_cost_usd) },
                    {
                      label: 'SLA penalty',
                      val: fmtRupee(financials.pnl.sla_penalty_usd),
                      color:
                        financials.pnl.sla_penalty_usd > 0
                          ? 'var(--status-crimson)'
                          : 'var(--ink-loud)',
                    },
                    { label: 'Demurrage', val: fmtRupee(financials.pnl.demurrage_usd) },
                    { label: 'Carbon', val: fmtRupee(financials.pnl.carbon_cost_usd) },
                  ].map((row) => (
                    <div key={row.label} className="flex justify-between">
                      <span className="font-ui" style={{ color: 'var(--ink-muted)' }}>
                        {row.label}
                      </span>
                      <span
                        className="font-mono tabular-nums"
                        style={{ color: row.color ?? 'var(--ink-loud)' }}
                      >
                        {row.val}
                      </span>
                    </div>
                  ))}
                  <div
                    className="flex justify-between pt-1.5 mt-1 border-t"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <span className="font-ui font-medium" style={{ color: 'var(--ink-body)' }}>
                      Margin
                    </span>
                    <span
                      className="font-mono font-semibold tabular-nums"
                      style={{
                        color:
                          financials.pnl.margin_usd >= 0
                            ? 'var(--status-jade)'
                            : 'var(--status-crimson)',
                      }}
                    >
                      {fmtRupee(financials.pnl.margin_usd)}{' '}
                      {financials.pnl.margin_pct != null &&
                        `(${(financials.pnl.margin_pct * 100).toFixed(1)}%)`}
                    </span>
                  </div>
                </div>
              ) : (
                <p className="font-ui text-[12px]" style={{ color: 'var(--ink-muted)' }}>
                  Loading…
                </p>
              )}
            </section>

            {/* Inline AI Copilot */}
            <section aria-label="AI copilot">
              <p
                className="font-ui text-[11.5px] font-semibold mb-1.5"
                style={{ color: 'var(--ink-muted)' }}
              >
                AI Copilot
              </p>
              <div className="space-y-2">
                <div className="flex gap-1.5">
                  <input
                    value={copilotQuestion}
                    onChange={(e) => setCopilotQuestion(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void askCopilot()}
                    placeholder={COPILOT_PLACEHOLDER}
                    disabled={copilotBusy}
                    className="flex-1 min-w-0 rounded-[4px] px-2.5 py-1.5 text-[12px] font-ui border focus:outline-none focus:border-[var(--accent-violet)]"
                    style={{
                      backgroundColor: 'var(--surface-solid)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--ink-loud)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => void askCopilot()}
                    disabled={copilotBusy || !copilotQuestion.trim()}
                    className="rounded-[6px] px-3 text-[12px] font-ui font-medium border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--accent-primary)',
                    }}
                  >
                    {copilotBusy ? '…' : 'Ask'}
                  </button>
                </div>
                {copilotError && (
                  <p className="font-ui text-[11px]" style={{ color: 'var(--status-crimson)' }}>
                    {copilotError}
                  </p>
                )}
                {copilotAnswer && (
                  <CopilotVerdictCard
                    verdict={{
                      answer: copilotAnswer.answer,
                      source: copilotAnswer.source,
                      provenance: String(copilotAnswer.provenance),
                    }}
                  />
                )}
              </div>
            </section>

            {/* Milestone Tracker */}
            <section
              aria-label="Route milestones"
              className="pt-3 border-t"
              style={{ borderColor: 'var(--border)' }}
            >
              <ShipmentMilestoneTracker
                legs={shipment.legs || []}
                alerts={alerts}
                origin={shipment.origin}
                destination={shipment.dest ?? shipment.destination}
                status={shipment.status}
              />
            </section>

            {/* Route Alternatives */}
            <section
              aria-label="Route alternatives"
              className="pt-3 border-t"
              style={{ borderColor: 'var(--border)' }}
            >
              <RouteAlternativesPanel
                shipmentId={shipmentId}
                refreshKey={refreshKey}
                viewerRole={normalizedRole}
                showTabs
              />
            </section>
          </>
        )}
      </div>
    </AnimatedSheet>
  );
}
