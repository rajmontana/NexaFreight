'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useParams } from 'next/navigation';
import {
  ArrowLeft,
  Ship,
  Plane,
  Truck,
  Train,
  Clock,
  DollarSign,
  Activity,
  FileText,
  Calendar,
  Layers,
  RefreshCw,
} from 'lucide-react';
import { useAuthStore } from '@/store/useAuthStore';
import ErrorBoundary from '@/components/ErrorBoundary';
import DossierHeaderCards, { buildDossierCards } from '@/components/DossierHeaderCards';
import ShipmentMilestoneTracker from '@/components/ShipmentMilestoneTracker';
import RouteAlternativesPanel from '@/components/RouteAlternativesPanel';
import RouteMiniMap from '@/components/RouteMiniMap';
import { ProvenanceChip } from '@/components/ProvenanceBadge';
import LoadingGlobe from '@/components/LoadingGlobe';
import {
  nexaClient,
  NexaHttpError,
  getAlerts,
  getPorts,
  getShipmentFinancials,
  getShipmentPrediction,
  getShipmentRoute,
  type Alert,
  type ShipmentDetail,
  type ShipmentFinancialsResponse,
  type ShipmentPredictResponse,
  type RouteFeatureCollection,
} from '@/lib/nexafreight';
import { formatInr, usdToInr, usdInrRate } from '@/lib/format/inr';

const MODE_ICONS: Record<string, typeof Ship> = {
  SEA: Ship,
  AIR: Plane,
  ROAD: Truck,
  RAIL: Train,
};

type PortFeat = {
  properties?: {
    locode?: string;
    un_locode?: string;
    name?: string;
    congestion_index?: number | null;
  };
};

function congestionLabel(idx: number): { label: string; color: string } {
  if (idx < 0.9) return { label: `Low · ${idx.toFixed(2)}×`, color: 'var(--status-jade)' };
  if (idx <= 1.2) return { label: `Moderate · ${idx.toFixed(2)}×`, color: 'var(--accent-primary)' };
  if (idx <= 1.5) return { label: `Elevated · ${idx.toFixed(2)}×`, color: 'var(--accent-ochre)' };
  return { label: `Severe · ${idx.toFixed(2)}×`, color: 'var(--status-crimson)' };
}

function prettyStatus(status: string | undefined): string {
  const s = String(status || '').replaceAll('_', ' ').toLowerCase();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Active';
}

function LiveTransitStatusCard({
  shipment,
  portFeats,
  p50Hours,
}: {
  shipment: ShipmentDetail;
  portFeats: PortFeat[] | null;
  p50Hours: number | null;
}) {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setNow(Date.now()), 0);
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      clearTimeout(t);
      clearInterval(id);
    };
  }, []);

  const legs = [...(shipment.legs || [])].sort(
    (a, b) => (a.sequence_number ?? a.sequence ?? 0) - (b.sequence_number ?? b.sequence ?? 0)
  );
  if (!legs.length) return null;

  const etaLeg = legs[legs.length - 1];
  const etaMs = etaLeg?.planned_arrival ? new Date(etaLeg.planned_arrival).getTime() : NaN;

  let countdown = '—';
  const countdownSub = etaLeg?.planned_arrival
    ? `Planned ${etaLeg.planned_arrival.slice(0, 16).replace('T', ' ')}`
    : 'No route plan';

  if (!Number.isNaN(etaMs) && now != null) {
    const diff = etaMs - now;
    if (diff <= 0) {
      countdown = shipment.status === 'DELIVERED' ? 'Arrived' : 'Imminent';
    } else {
      const d = Math.floor(diff / 86_400_000);
      const h = Math.floor((diff % 86_400_000) / 3_600_000);
      const m = Math.floor((diff % 3_600_000) / 60_000);
      countdown =
        d > 0 ? `${d}d ${String(h).padStart(2, '0')}h` : `${h}h ${String(m).padStart(2, '0')}m`;
    }
  }

  const slipH = legs.reduce(
    (s, l) =>
      l.actual_arrival && l.planned_arrival
        ? s +
          (new Date(l.actual_arrival).getTime() - new Date(l.planned_arrival).getTime()) /
            3_600_000
        : s,
    0
  );
  const variance =
    Math.abs(slipH) > 0.05
      ? `${slipH > 0 ? '+' : '−'}${Math.abs(slipH).toFixed(1)} h`
      : 'On plan';
  const varianceTone =
    slipH > 2
      ? 'var(--status-crimson)'
      : slipH > 0.5
        ? 'var(--accent-ochre)'
        : 'var(--status-jade)';

  const active =
    legs.find((l) => l.status === 'IN_PROGRESS') ??
    legs.find((l) => l.status === 'PLANNED') ??
    etaLeg;
  const corridorSub =
    [active?.mode, active?.vessel?.name || active?.flight_number].filter(Boolean).join(' · ') ||
    'Scheduled leg';

  const portFeat = (portFeats || []).find(
    (f) =>
      (f.properties?.locode || f.properties?.un_locode) ===
      (active?.destination || shipment.destination)
  );
  const cIdx = portFeat?.properties?.congestion_index;
  const cong = typeof cIdx === 'number' ? congestionLabel(cIdx) : null;

  return (
    <section
      className="p-4 rounded-[8px] border"
      style={{
        backgroundColor: 'var(--surface-solid)',
        borderColor: 'var(--border)',
      }}
      aria-label="Live transit status telemetry"
    >
      <div
        className="flex items-center justify-between pb-2.5 border-b mb-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <div className="flex items-center gap-2">
          <Clock className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
          <h3 className="font-display text-[14.5px] font-semibold m-0" style={{ color: 'var(--ink-loud)' }}>
            Live transit status
          </h3>
        </div>
        <span
          className="font-ui text-[10.5px] font-medium border rounded-full px-2 py-0.5"
          style={{
            color: 'var(--status-jade)',
            borderColor: 'var(--border)',
            backgroundColor: 'var(--bg-subtle)',
          }}
        >
          Live feed
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2.5 font-ui">
        <div className="p-2.5 rounded-[6px] border flex flex-col gap-0.5" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}>
          <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            Time to destination
          </span>
          <span className="font-display text-[17px] font-semibold tabular-nums" style={{ color: 'var(--ink-loud)' }}>
            {countdown}
          </span>
          <span className="text-[10.5px] truncate" style={{ color: 'var(--ink-muted)' }}>
            {countdownSub}
          </span>
        </div>

        <div className="p-2.5 rounded-[6px] border flex flex-col gap-0.5" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}>
          <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            Schedule variance
          </span>
          <span className="font-display text-[17px] font-semibold tabular-nums" style={{ color: varianceTone }}>
            {variance}
          </span>
          <span className="text-[10.5px] truncate" style={{ color: 'var(--ink-muted)' }}>
            {shipment.status === 'DELIVERED'
              ? 'Voyage completed'
              : `P50 ${p50Hours != null ? `${p50Hours.toFixed(1)} h` : '—'}`}
          </span>
        </div>

        <div className="p-2.5 rounded-[6px] border flex flex-col gap-0.5" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}>
          <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            Active corridor
          </span>
          <span className="font-mono text-[12.5px] font-semibold truncate" style={{ color: 'var(--ink-loud)' }}>
            {active?.origin || '—'} → {active?.destination || '—'}
          </span>
          <span className="text-[10.5px] truncate" style={{ color: 'var(--ink-muted)' }}>
            {corridorSub}
          </span>
        </div>

        <div className="p-2.5 rounded-[6px] border flex flex-col gap-0.5" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}>
          <span className="text-[11px] truncate" style={{ color: 'var(--ink-muted)' }}>
            Port congestion · {active?.destination || shipment.destination}
          </span>
          <span className="font-display text-[14.5px] font-semibold tabular-nums truncate" style={{ color: cong?.color ?? 'var(--ink-muted)' }}>
            {cong?.label ?? 'No feed'}
          </span>
          <span className="text-[10.5px] truncate" style={{ color: 'var(--ink-muted)' }}>
            {portFeat?.properties?.name || 'Port index pending'}
          </span>
        </div>
      </div>
    </section>
  );
}

function ShipmentDossierPageContent() {
  const router = useRouter();
  const routeParams = useParams();
  const shipmentId = String(routeParams?.id || '');

  const { isAuthenticated, isHydrated, user } = useAuthStore();
  const canSeeFinancials = user?.role === 'ADMIN' || user?.role === 'OPERATOR';

  const [shipment, setShipment] = useState<ShipmentDetail | null>(null);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [financials, setFinancials] = useState<ShipmentFinancialsResponse | null>(null);
  const [financialsDenied, setFinancialsDenied] = useState(false);
  const [prediction, setPrediction] = useState<ShipmentPredictResponse | null>(null);
  const [routeData, setRouteData] = useState<RouteFeatureCollection | null>(null);
  const [portFeats, setPortFeats] = useState<PortFeat[] | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const requestKey =
    shipmentId && isHydrated && isAuthenticated
      ? `${shipmentId}|${canSeeFinancials}|${refreshTick}`
      : null;
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{ key: string; message: string } | null>(null);

  const loading = Boolean(requestKey && settledKey !== requestKey);
  const error = requestKey && errorState?.key === requestKey ? errorState.message : null;

  useEffect(() => {
    if (isHydrated && !isAuthenticated) {
      router.replace('/login');
    }
  }, [isHydrated, isAuthenticated, router]);

  const handleRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!requestKey || !shipmentId) return;

    let cancelled = false;

    nexaClient
      .getShipmentDetail(shipmentId)
      .then((detail) => {
        if (!cancelled) {
          if (detail) setShipment(detail as ShipmentDetail);
          setErrorState(null);
          setSettledKey(requestKey);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorState({
            key: requestKey,
            message: err?.message || 'Failed to load shipment',
          });
          setSettledKey(requestKey);
        }
      });

    Promise.all([
      getAlerts().catch(() => ({ alerts: [] as Alert[] })),
      canSeeFinancials
        ? getShipmentFinancials(shipmentId).catch((err) => {
            if (err instanceof NexaHttpError && err.status === 403) {
              setFinancialsDenied(true);
            }
            return null;
          })
        : Promise.resolve(null),
      getShipmentPrediction(shipmentId).catch(() => null),
      getShipmentRoute(shipmentId).catch(() => null),
      getPorts().catch(() => null),
    ]).then(([alertsResp, finResp, predResp, routeResp, portsResp]) => {
      if (!cancelled) {
        setAlerts(alertsResp.alerts.filter((a) => a.shipment_id === shipmentId));
        setFinancials(finResp);
        if (!canSeeFinancials) setFinancialsDenied(true);
        setPrediction(predResp);
        setRouteData(routeResp);
        const pf = portsResp as unknown as { features?: PortFeat[] } | PortFeat[] | null;
        setPortFeats(pf ? (Array.isArray(pf) ? pf : pf.features ?? []) : null);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [requestKey, shipmentId, canSeeFinancials]);

  if (!isHydrated || !isAuthenticated) return null;

  const refNumber = `NF-${shipmentId.slice(0, 8).toUpperCase()}`;
  const fxRate = usdInrRate();

  const totalLegCo2 = shipment?.legs?.reduce((sum, leg) => sum + (leg.co2_kg || 0), 0) || null;
  const dossierCards = buildDossierCards({
    origin: shipment?.origin,
    destination: shipment?.dest ?? shipment?.destination,
    status: shipment?.status,
    slaDeadline:
      shipment?.strictest_sla_deadline ??
      (shipment as { sla_deadline?: string })?.sla_deadline ??
      shipment?.orders?.[0]?.sla_deadline ??
      null,
    slaStatus:
      shipment?.orders?.[0]?.sla_status ??
      (shipment as { sla_status?: string })?.sla_status ??
      (shipment?.status === 'DELAYED' ? 'LATE' : 'ON_TIME'),
    exposureUsd: financials
      ? (financials.pnl?.sla_penalty_usd || 0) + (financials.pnl?.demurrage_usd || 0)
      : null,
    co2Kg: totalLegCo2 ?? (shipment as { kg_co2?: number })?.kg_co2 ?? null,
    containers: shipment?.container_count,
  });

  const predConfidencePct =
    shipment?.status === 'DELIVERED'
      ? 100
      : prediction
        ? prediction.sla_risk_level === 'BREACH'
          ? 18
          : prediction.sla_risk_level === 'HIGH'
            ? 38
            : prediction.sla_risk_level === 'MEDIUM'
              ? 68
              : 94
        : null;

  const statusTone =
    shipment?.status === 'DELAYED'
      ? 'var(--status-crimson)'
      : shipment?.status === 'DELIVERED'
        ? 'var(--status-jade)'
        : 'var(--accent-primary)';

  return (
    <div
      className="min-h-screen flex flex-col canvas-dot-grid"
      style={{ color: 'var(--ink-loud)' }}
    >
      <div className="sm:pl-[58px] pb-[72px] sm:pb-8 min-h-screen flex flex-col">
        {/* Clean Breadcrumb Header */}
        <header
          className="h-12 border-b flex items-center justify-between px-4 sm:px-5 sticky top-0 z-[1040] select-none shrink-0 backdrop-blur-md"
          style={{
            backgroundColor: 'var(--surface-glass)',
            borderColor: 'var(--border)',
          }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Link
              href="/shipments"
              className="inline-flex items-center gap-1.5 text-[12px] font-ui font-medium transition-colors hover:text-[var(--accent-primary)] shrink-0"
              style={{ color: 'var(--ink-muted)' }}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Manifest</span>
            </Link>

            <span style={{ color: 'var(--border-strong)' }}>/</span>

            <div className="flex items-center gap-2 min-w-0">
              <span
                className="font-display text-[14.5px] font-semibold tracking-[-0.015em] truncate"
                style={{ color: 'var(--ink-loud)' }}
              >
                Waybill <span className="font-mono text-[13px]">{refNumber}</span>
              </span>
              <span
                className="hidden lg:inline font-mono text-[11px] truncate"
                style={{ color: 'var(--ink-muted)' }}
              >
                {shipmentId}
              </span>
            </div>

            <ProvenanceChip provenance={shipment?.provenance || 'REAL'} size="xs" />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-ui text-[11.5px] font-medium"
              style={{
                color: statusTone,
                backgroundColor: `color-mix(in srgb, ${statusTone} 12%, transparent)`,
              }}
            >
              <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: statusTone }} />
              {loading ? 'Loading…' : prettyStatus(shipment?.status)}
            </span>

            <button
              type="button"
              onClick={handleRefresh}
              className="w-8 h-8 inline-flex items-center justify-center rounded-[7px] border cursor-pointer transition-colors hover:border-[var(--accent-primary)]"
              style={{
                borderColor: 'var(--border)',
                backgroundColor: 'var(--surface-solid)',
                color: 'var(--ink-muted)',
              }}
              title="Refresh dossier"
              aria-label="Refresh dossier"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </header>

        {/* Body */}
        {loading && !shipment ? (
          <div className="flex-1 flex items-center justify-center py-20">
            <LoadingGlobe caption="Loading shipment dossier…" size={140} />
          </div>
        ) : error ? (
          <main className="flex-1 p-8 max-w-2xl mx-auto flex flex-col items-center justify-center">
            <div
              className="p-6 rounded-[10px] border font-ui text-[13px] text-center max-w-md"
              style={{
                borderColor: 'var(--status-crimson)',
                backgroundColor: 'var(--surface-solid)',
                color: 'var(--status-crimson)',
              }}
            >
              <p className="font-display text-[16px] font-semibold mb-1.5">Could not load shipment</p>
              <p className="mb-4" style={{ color: 'var(--ink-body)' }}>
                {error}
              </p>
              <button
                type="button"
                onClick={handleRefresh}
                className="px-4 py-1.5 rounded-[7px] border font-ui font-medium text-[12px] cursor-pointer"
                style={{
                  borderColor: 'var(--status-crimson)',
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--status-crimson)',
                }}
              >
                Retry
              </button>
            </div>
          </main>
        ) : (
          <main className="flex-1 px-4 sm:px-5 py-4 max-w-[1440px] w-full mx-auto space-y-4">
            {/* Row 1: 4-Column Executive KPI Strip */}
            <DossierHeaderCards cards={dossierCards} columns={4} />

            {/* Row 2: Route Map + Legs (Left 7) | Risk Quantiles + Live Status (Right 5) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              <div className="lg:col-span-7 space-y-4 min-w-0">
                <RouteMiniMap
                  routeData={routeData}
                  origin={shipment?.origin}
                  destination={shipment?.dest ?? shipment?.destination}
                  status={shipment?.status}
                  legs={shipment?.legs || []}
                />

                {shipment?.legs && shipment.legs.length > 0 && (
                  <section
                    className="p-4 rounded-[8px] border"
                    style={{
                      backgroundColor: 'var(--surface-solid)',
                      borderColor: 'var(--border)',
                    }}
                    aria-label="Multimodal Legs Timeline"
                  >
                    <div
                      className="flex items-center justify-between pb-2.5 border-b mb-3"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <div className="flex items-center gap-2">
                        <Layers className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
                        <h3 className="font-display text-[14.5px] font-semibold m-0" style={{ color: 'var(--ink-loud)' }}>
                          Route legs ({shipment.legs.length})
                        </h3>
                      </div>
                      <span className="font-ui text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                        Transport chain
                      </span>
                    </div>

                    <div className="space-y-2">
                      {shipment.legs.map((leg, idx) => {
                        const ModeIcon = MODE_ICONS[leg.mode] || Ship;
                        return (
                          <div
                            key={leg.id || idx}
                            className="px-3 py-2 rounded-[6px] border flex flex-wrap items-center justify-between gap-2 font-ui text-[12px]"
                            style={{
                              borderColor: 'var(--border)',
                              backgroundColor: 'var(--bg-subtle)',
                            }}
                          >
                            <div className="flex items-center gap-2.5">
                              <span
                                className="w-5 h-5 rounded-[4px] border flex items-center justify-center font-display font-semibold text-[11px]"
                                style={{
                                  backgroundColor: 'var(--surface-solid)',
                                  borderColor: 'var(--border)',
                                  color: 'var(--ink-loud)',
                                }}
                              >
                                {idx + 1}
                              </span>
                              <span
                                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-medium"
                                style={{
                                  backgroundColor: 'var(--surface-solid)',
                                  borderColor: 'var(--border)',
                                  color: 'var(--ink-loud)',
                                }}
                              >
                                <ModeIcon className="w-3 h-3" style={{ color: 'var(--accent-primary)' }} />
                                {leg.mode.charAt(0) + leg.mode.slice(1).toLowerCase()}
                              </span>
                              <span className="font-mono text-[11px]" style={{ color: 'var(--ink-body)' }}>
                                {leg.origin || '—'} → {leg.destination || '—'}
                              </span>
                              <span className="tabular-nums text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                                {leg.distance_km ? `${Math.round(leg.distance_km).toLocaleString()} km` : '—'}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-3 text-[11px]">
                              {leg.planned_departure && (
                                <span className="inline-flex items-center gap-1" style={{ color: 'var(--ink-muted)' }}>
                                  <Calendar className="w-3 h-3" />
                                  {new Date(leg.planned_departure).toLocaleDateString('en-GB', {
                                    day: '2-digit',
                                    month: 'short',
                                  })}
                                </span>
                              )}
                              {leg.planned_arrival && (
                                <span className="inline-flex items-center gap-1" style={{ color: 'var(--ink-muted)' }}>
                                  <Clock className="w-3 h-3" />
                                  {new Date(leg.planned_arrival).toLocaleDateString('en-GB', {
                                    day: '2-digit',
                                    month: 'short',
                                  })}
                                </span>
                              )}
                              <span
                                className="px-2 py-0.5 rounded-full text-[10.5px] font-medium border"
                                style={{
                                  borderColor: 'var(--border)',
                                  backgroundColor: 'var(--surface-solid)',
                                  color: 'var(--ink-loud)',
                                }}
                              >
                                {prettyStatus(leg.status || 'PLANNED')}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}
              </div>

              <div className="lg:col-span-5 space-y-4 min-w-0">
                {/* Empirical Transit Quantiles & SLA Risk */}
                <section
                  className="p-4 rounded-[8px] border"
                  style={{
                    backgroundColor: 'var(--surface-solid)',
                    borderColor: 'var(--border)',
                  }}
                  aria-label="Empirical Transit Quantiles & SLA Risk Assessment"
                >
                  <div
                    className="flex items-center justify-between pb-2.5 border-b mb-3"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <div className="flex items-center gap-2">
                      <Activity className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
                      <h3 className="font-display text-[14.5px] font-semibold m-0" style={{ color: 'var(--ink-loud)' }}>
                        SLA risk &amp; delay estimate
                      </h3>
                    </div>
                    <ProvenanceChip
                      provenance={
                        shipment?.status === 'DELIVERED' ? 'REAL' : prediction?.provenance || 'DERIVED'
                      }
                      size="xs"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 font-ui mb-3">
                    <div className="p-2.5 rounded-[6px] border flex flex-col gap-0.5" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}>
                      <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                        Expected delay (P50)
                      </span>
                      <span className="font-display text-[18px] font-semibold tabular-nums" style={{ color: 'var(--ink-loud)' }}>
                        {shipment?.status === 'DELIVERED'
                          ? '0.0 h'
                          : prediction
                            ? `${prediction.delay_p50_hours.toFixed(1)} h`
                            : '—'}
                      </span>
                      <span className="text-[10.5px]" style={{ color: 'var(--ink-muted)' }}>
                        {shipment?.status === 'DELIVERED'
                          ? 'Voyage completed'
                          : prediction
                            ? 'Empirical lane residual'
                            : 'Model offline'}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-[6px] border flex flex-col gap-1" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}>
                      <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                        Risk tier
                      </span>
                      <div>
                        <span
                          className="inline-flex px-2.5 py-0.5 rounded-full text-[12px] font-semibold border"
                          style={{
                            borderColor:
                              shipment?.status === 'DELIVERED'
                                ? 'var(--status-jade)'
                                : prediction?.sla_risk_level === 'BREACH' ||
                                    prediction?.sla_risk_level === 'HIGH'
                                  ? 'var(--status-crimson)'
                                  : prediction?.sla_risk_level === 'MEDIUM'
                                    ? 'var(--accent-ochre)'
                                    : 'var(--status-jade)',
                            color:
                              shipment?.status === 'DELIVERED'
                                ? 'var(--status-jade)'
                                : prediction?.sla_risk_level === 'BREACH' ||
                                    prediction?.sla_risk_level === 'HIGH'
                                  ? 'var(--status-crimson)'
                                  : prediction?.sla_risk_level === 'MEDIUM'
                                    ? 'var(--accent-ochre)'
                                    : 'var(--status-jade)',
                            backgroundColor: 'var(--surface-solid)',
                          }}
                        >
                          {shipment?.status === 'DELIVERED'
                            ? 'Fulfilled'
                            : prettyStatus(prediction?.sla_risk_level)}
                        </span>
                      </div>
                      {prediction?.model_version && shipment?.status !== 'DELIVERED' && (
                        <span className="text-[10.5px]" style={{ color: 'var(--ink-muted)' }}>
                          Model v{prediction.model_version}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="p-2.5 rounded-[6px] border flex flex-col gap-1.5" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}>
                    <div className="flex justify-between items-center font-ui text-[11.5px]">
                      <span style={{ color: 'var(--ink-muted)' }}>On-time confidence</span>
                      <span className="font-display font-semibold tabular-nums" style={{ color: 'var(--ink-loud)' }}>
                        {predConfidencePct != null ? `${predConfidencePct}%` : '—'}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--border)' }}>
                      {predConfidencePct != null && (
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${predConfidencePct}%`,
                            backgroundColor:
                              predConfidencePct >= 75
                                ? 'var(--status-jade)'
                                : predConfidencePct >= 45
                                  ? 'var(--accent-ochre)'
                                  : 'var(--status-crimson)',
                          }}
                        />
                      )}
                    </div>
                  </div>
                </section>

                {/* Live Transit Status */}
                {shipment && (
                  <LiveTransitStatusCard
                    shipment={shipment}
                    portFeats={portFeats}
                    p50Hours={prediction?.delay_p50_hours ?? null}
                  />
                )}
              </div>
            </div>

            {/* Row 3: Milestones + Audit (Left 5) | Financials + Alternatives (Right 7) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              <div className="lg:col-span-5 space-y-4 min-w-0">
                {shipment && (
                  <section
                    className="p-4 rounded-[8px] border"
                    style={{
                      backgroundColor: 'var(--surface-solid)',
                      borderColor: 'var(--border)',
                    }}
                    aria-label="Transit Milestones"
                  >
                    <ShipmentMilestoneTracker
                      legs={shipment.legs || []}
                      alerts={alerts}
                      origin={shipment.origin}
                      destination={shipment.dest ?? shipment.destination}
                      status={shipment.status}
                    />
                  </section>
                )}

                <section
                  className="p-4 rounded-[8px] border"
                  style={{
                    backgroundColor: 'var(--surface-solid)',
                    borderColor: 'var(--border)',
                  }}
                  aria-label="Audit Events Log"
                >
                  <div
                    className="flex items-center justify-between pb-2.5 border-b mb-3"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
                      <h3 className="font-display text-[14.5px] font-semibold m-0" style={{ color: 'var(--ink-loud)' }}>
                        Audit chronology
                      </h3>
                    </div>
                    <span className="font-ui text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                      Immutable log
                    </span>
                  </div>

                  {shipment?.events && shipment.events.length > 0 ? (
                    <div className="space-y-2 font-ui text-[12px]">
                      {shipment.events.map((evt, idx) => (
                        <div
                          key={evt.id || idx}
                          className="p-2.5 rounded-[6px] border flex flex-wrap items-center justify-between gap-2"
                          style={{
                            borderColor: 'var(--border)',
                            backgroundColor: 'var(--bg-subtle)',
                          }}
                        >
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold" style={{ color: 'var(--ink-loud)' }}>
                                {prettyStatus(evt.event_type || evt.type || 'STATUS_UPDATE')}
                              </span>
                              <span className="text-[11px] tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                                {new Date(evt.timestamp).toLocaleDateString('en-GB', {
                                  day: '2-digit',
                                  month: 'short',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>
                            <span className="text-[11.5px]" style={{ color: 'var(--ink-body)' }}>
                              {evt.message || evt.description}
                            </span>
                          </div>
                          {evt.actor && (
                            <span
                              className="text-[10.5px] border px-2 py-0.5 rounded-full shrink-0"
                              style={{
                                color: 'var(--ink-muted)',
                                borderColor: 'var(--border)',
                                backgroundColor: 'var(--surface-solid)',
                              }}
                            >
                              {evt.actor}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div
                      className="p-3.5 rounded-[6px] border font-ui text-[12px]"
                      style={{
                        borderColor: 'var(--border)',
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--ink-muted)',
                      }}
                    >
                      No audit events recorded for this shipment yet. Carrier EDI updates, SLA
                      checks, and operator actions will appear here once logged.
                    </div>
                  )}
                </section>
              </div>

              <div className="lg:col-span-7 space-y-4 min-w-0">
                {/* Financials & PnL Ledger (₹) */}
                <section
                  className="p-4 rounded-[8px] border"
                  style={{
                    backgroundColor: 'var(--surface-solid)',
                    borderColor: 'var(--border)',
                  }}
                  aria-label="Financial PnL Ledger"
                >
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b mb-3"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <div className="flex items-center gap-2">
                      <DollarSign className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
                      <h3 className="font-display text-[14.5px] font-semibold m-0" style={{ color: 'var(--ink-loud)' }}>
                        Financials &amp; PnL (₹)
                      </h3>
                    </div>
                    <div className="flex items-center gap-2">
                      <ProvenanceChip provenance={financials?.provenance || 'DERIVED'} size="xs" />
                      <span
                        className="font-ui text-[11px]"
                        style={{ color: 'var(--ink-muted)' }}
                        title={`Converted from USD at fx.usd_inr = ${fxRate}`}
                      >
                        INR basis
                      </span>
                    </div>
                  </div>

                  {!canSeeFinancials || financialsDenied ? (
                    <div
                      className="p-3.5 rounded-[6px] border text-[12px] font-ui"
                      style={{
                        borderColor: 'var(--border)',
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--ink-muted)',
                      }}
                    >
                      Financial detail is restricted to Operator and Admin roles.
                    </div>
                  ) : financials ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div className="p-2.5 rounded-[6px] border" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}>
                          <span className="font-ui text-[11px] block" style={{ color: 'var(--ink-muted)' }}>Revenue</span>
                          <span className="font-display text-[15px] font-semibold tabular-nums" style={{ color: 'var(--ink-loud)' }}>
                            {formatInr(usdToInr(financials.pnl.revenue_usd))}
                          </span>
                        </div>

                        <div className="p-2.5 rounded-[6px] border" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}>
                          <span className="font-ui text-[11px] block" style={{ color: 'var(--ink-muted)' }}>Freight cost</span>
                          <span className="font-display text-[15px] font-semibold tabular-nums" style={{ color: 'var(--ink-loud)' }}>
                            {formatInr(usdToInr(financials.pnl.freight_cost_usd))}
                          </span>
                        </div>

                        <div className="p-2.5 rounded-[6px] border" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}>
                          <span className="font-ui text-[11px] block" style={{ color: 'var(--ink-muted)' }}>SLA penalty</span>
                          <span
                            className="font-display text-[15px] font-semibold tabular-nums"
                            style={{
                              color:
                                financials.pnl.sla_penalty_usd > 0
                                  ? 'var(--status-crimson)'
                                  : 'var(--ink-loud)',
                            }}
                          >
                            {formatInr(usdToInr(financials.pnl.sla_penalty_usd))}
                          </span>
                        </div>

                        <div className="p-2.5 rounded-[6px] border" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}>
                          <span className="font-ui text-[11px] block" style={{ color: 'var(--ink-muted)' }}>Net margin</span>
                          <span
                            className="font-display text-[15px] font-semibold tabular-nums"
                            style={{
                              color:
                                financials.pnl.margin_usd >= 0
                                  ? 'var(--status-jade)'
                                  : 'var(--status-crimson)',
                            }}
                          >
                            {formatInr(usdToInr(financials.pnl.margin_usd))}{' '}
                            {financials.pnl.margin_pct != null && (
                              <span className="font-ui text-[11px] font-medium">
                                ({(financials.pnl.margin_pct * 100).toFixed(1)}%)
                              </span>
                            )}
                          </span>
                        </div>
                      </div>

                      {financials.orders && financials.orders.length > 0 && (
                        <div className="border rounded-[6px] overflow-x-auto" style={{ borderColor: 'var(--border)' }}>
                          <table className="w-full text-left font-ui text-[12px] border-collapse">
                            <thead
                              className="border-b text-[11px]"
                              style={{
                                backgroundColor: 'var(--bg-subtle)',
                                borderColor: 'var(--border)',
                                color: 'var(--ink-muted)',
                              }}
                            >
                              <tr>
                                <th className="py-2 px-3 font-medium">Order</th>
                                <th className="py-2 px-3 font-medium">SLA</th>
                                <th className="py-2 px-3 font-medium text-right">Revenue (₹)</th>
                                <th className="py-2 px-3 font-medium text-right">Shipping (₹)</th>
                              </tr>
                            </thead>
                            <tbody>
                              {financials.orders.map((ord) => (
                                <tr
                                  key={ord.order_number}
                                  className="border-b last:border-b-0 hover:bg-[var(--bg-subtle)]"
                                  style={{ borderColor: 'var(--border)' }}
                                >
                                  <td className="py-2 px-3 font-mono text-[11.5px] font-medium" style={{ color: 'var(--ink-loud)' }}>
                                    {ord.order_number}
                                  </td>
                                  <td className="py-2 px-3">
                                    <span
                                      className="px-2 py-0.5 rounded-full text-[10.5px] font-medium border"
                                      style={{
                                        borderColor: 'var(--border)',
                                        backgroundColor: 'var(--surface-solid)',
                                        color: 'var(--ink-loud)',
                                      }}
                                    >
                                      {prettyStatus(ord.sla_status)}
                                    </span>
                                  </td>
                                  <td className="py-2 px-3 text-right font-display tabular-nums font-semibold" style={{ color: 'var(--ink-loud)' }}>
                                    {formatInr(usdToInr(ord.revenue || 0))}
                                  </td>
                                  <td className="py-2 px-3 text-right font-display tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                                    {formatInr(usdToInr(ord.shipping_cost || 0))}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div
                      className="p-3.5 rounded-[6px] border text-[12px] font-ui"
                      style={{
                        borderColor: 'var(--border)',
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--ink-muted)',
                      }}
                    >
                      Financial figures are pending settlement or unavailable.
                    </div>
                  )}
                </section>

                {/* Route Alternatives */}
                {shipment && (
                  <section
                    className="p-4 rounded-[8px] border"
                    style={{
                      backgroundColor: 'var(--surface-solid)',
                      borderColor: 'var(--border)',
                    }}
                    aria-label="Route Alternatives"
                  >
                    <RouteAlternativesPanel
                      shipmentId={shipmentId}
                      viewerRole={user?.role ?? 'VIEWER'}
                      showTabs
                    />
                  </section>
                )}
              </div>
            </div>
          </main>
        )}
      </div>
    </div>
  );
}

export default function ShipmentDossierPage() {
  return (
    <ErrorBoundary name="Shipment Dossier">
      <ShipmentDossierPageContent />
    </ErrorBoundary>
  );
}
