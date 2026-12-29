'use client';

import { memo } from 'react';
import { Ship, Truck, Train, Plane, AlertTriangle, CheckCircle2, ArrowRight } from 'lucide-react';
import type { Leg, TransportMode, Alert } from '@/lib/nexafreight';
import { formatInr, usdToInr } from '@/lib/format/inr';
import ProvenanceBadge from './ProvenanceBadge';

interface ShipmentMilestoneTrackerProps {
  legs: Leg[];
  alerts?: Alert[];
  origin?: string | null;
  destination?: string | null;
  status?: string | null;
}

const getModeIcon = (mode: TransportMode | string) => {
  const m = String(mode || '').toUpperCase();
  switch (m) {
    case 'SEA':
    case 'VESSEL':
    case 'OCEAN':
    case 'MARITIME':
      return Ship;
    case 'ROAD':
    case 'TRUCK':
    case 'DRAYAGE':
      return Truck;
    case 'RAIL':
    case 'TRAIN':
      return Train;
    case 'AIR':
    case 'FLIGHT':
    case 'PLANE':
      return Plane;
    default:
      return Ship;
  }
};

const formatLegDate = (iso?: string | null) => {
  if (!iso) return 'TBD';
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '—';
  }
};

function ShipmentMilestoneTracker({
  legs,
  alerts = [],
  origin,
  destination,
  status,
}: ShipmentMilestoneTrackerProps) {
  if (!legs || legs.length === 0) {
    return (
      <div
        className="p-3 rounded-[6px] border text-[12px] font-ui"
        style={{
          borderColor: 'var(--border)',
          backgroundColor: 'var(--surface-solid)',
          color: 'var(--ink-muted)',
        }}
      >
        No multimodal transit legs registered for this shipment.
      </div>
    );
  }

  const isShipmentDelivered = String(status || '').toUpperCase() === 'DELIVERED';
  const hasCriticalAlert = alerts.some(
    (a) => a.severity === 'CRITICAL' || a.severity === 'HIGH'
  );

  return (
    <div className="flex flex-col gap-2.5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <span
          className="text-[13px] font-display font-semibold"
          style={{ color: 'var(--ink-loud)' }}
        >
          Transit milestones ({legs.length})
        </span>
        <span
          className="text-[10.5px] font-ui font-medium px-2 py-0.5 rounded-full border"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: hasCriticalAlert
              ? 'var(--status-crimson)'
              : isShipmentDelivered
                ? 'var(--status-jade)'
                : 'var(--accent-primary)',
            color: hasCriticalAlert
              ? 'var(--status-crimson)'
              : isShipmentDelivered
                ? 'var(--status-jade)'
                : 'var(--accent-primary)',
          }}
        >
          {String(status || 'In transit').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
        </span>
      </div>

      {/* Critical / Disruption Alert Banner */}
      {alerts.length > 0 && (
        <div
          className="p-2.5 rounded-[4px] border flex items-start gap-2"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--status-crimson) 8%, transparent)',
            borderColor: 'var(--status-crimson)',
          }}
        >
          <AlertTriangle
            className="w-3.5 h-3.5 shrink-0 mt-0.5"
            style={{ color: 'var(--status-crimson)' }}
          />
          <div className="flex flex-col text-[11.5px] font-ui leading-tight min-w-0">
            <span
              className="font-semibold"
              style={{ color: 'var(--status-crimson)' }}
            >
              {(alerts[0].disruption_type || 'Disruption detected').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
            </span>
            <span
              className="text-[11px] mt-0.5 tabular-nums"
              style={{ color: 'var(--ink-body)' }}
            >
              Financial exposure: {formatInr(usdToInr(alerts[0].financial_exposure || 0))} · Active
              security / bottleneck alert
            </span>
          </div>
        </div>
      )}

      {/* Connected Vertical Leg Stepper */}
      <div
        className="relative pl-3.5 border-l-2 flex flex-col gap-3 py-1 my-0.5"
        style={{ borderColor: 'var(--border)' }}
      >
        {legs.map((leg, idx) => {
          const ModeIcon = getModeIcon(leg.mode);
          const isCompleted = isShipmentDelivered || leg.status === 'COMPLETED';
          const isCurrent =
            !isCompleted &&
            (leg.status === 'IN_PROGRESS' ||
              (leg.status as string) === 'IN_TRANSIT' ||
              (!leg.status && idx === 0));
          const legAlert = alerts.length > 0 && !isCompleted && (isCurrent || idx === 0);

          return (
            <div key={String(leg.id || idx)} className="relative flex flex-col gap-1.5">
              {/* Stepper node circle */}
              <div
                className="absolute -left-[22px] top-2 w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center"
                style={{
                  backgroundColor: isCompleted
                    ? 'var(--status-jade)'
                    : isCurrent
                      ? 'var(--accent-primary)'
                      : 'var(--surface-solid)',
                  borderColor: isCompleted
                    ? 'var(--status-jade)'
                    : isCurrent
                      ? 'var(--accent-primary)'
                      : 'var(--border-strong)',
                }}
              >
                {isCompleted && <CheckCircle2 className="w-2.5 h-2.5 text-white" />}
                {isCurrent && (
                  <span className="w-1.5 h-1.5 rounded-full bg-white" />
                )}
              </div>

              {/* Leg Card */}
              <div
                className="p-2.5 rounded-[4px] border transition-colors"
                style={{
                  backgroundColor: isCurrent
                    ? 'color-mix(in srgb, var(--accent-primary) 5%, var(--surface-solid))'
                    : 'var(--surface-solid)',
                  borderColor: legAlert
                    ? 'var(--status-crimson)'
                    : isCurrent
                      ? 'var(--accent-primary)'
                      : 'var(--border)',
                }}
              >
                {/* Leg Header */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1.5">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="p-1 rounded-[3px] border"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        borderColor: 'var(--border)',
                        color: 'var(--ink-loud)',
                      }}
                    >
                      <ModeIcon className="w-3.5 h-3.5 shrink-0" />
                    </span>
                    <span
                      className="text-[12px] font-semibold font-display"
                      style={{ color: 'var(--ink-loud)' }}
                    >
                      Leg {idx + 1}: {String(leg.mode || '').charAt(0) + String(leg.mode || '').slice(1).toLowerCase()}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {leg.provenance && (
                      <ProvenanceBadge provenance={leg.provenance} size="xs" />
                    )}
                    <span
                      className="text-[10.5px] font-ui font-medium"
                      style={{
                        color: isCompleted
                          ? 'var(--status-jade)'
                          : isCurrent
                            ? 'var(--accent-primary)'
                            : 'var(--ink-muted)',
                      }}
                    >
                      {String(leg.status || (isCurrent ? 'In transit' : 'Scheduled')).replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                    </span>
                  </div>
                </div>

                {/* Origin -> Destination UN/LOCODE */}
                <div
                  className="flex flex-wrap items-center gap-2 text-[12px] font-semibold font-mono mb-1"
                  style={{ color: 'var(--ink-loud)' }}
                >
                  <span>{leg.origin || origin || 'ORIGIN'}</span>
                  <ArrowRight className="w-3 h-3" style={{ color: 'var(--ink-muted)' }} />
                  <span>{leg.destination || destination || 'DEST'}</span>
                  {leg.vessel && (
                    <span
                      className="text-[11px] font-ui font-normal ml-auto truncate max-w-[140px]"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      {leg.vessel.name || `MMSI ${leg.vessel.mmsi}`}
                    </span>
                  )}
                  {leg.flight_number && (
                    <span
                      className="text-[11px] font-ui font-normal ml-auto"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      Flight {leg.flight_number}
                    </span>
                  )}
                </div>

                {/* DEP / ARR */}
                <div
                  className="grid grid-cols-2 gap-2 pt-1.5 border-t text-[11px] font-ui"
                  style={{
                    borderColor: 'var(--border)',
                    color: 'var(--ink-muted)',
                  }}
                >
                  <div>
                    <span>Dep </span>
                    <span className="tabular-nums font-medium" style={{ color: 'var(--ink-loud)' }}>
                      {formatLegDate(leg.actual_departure || leg.planned_departure)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span>Arr </span>
                    <span className="tabular-nums font-medium" style={{ color: 'var(--ink-loud)' }}>
                      {formatLegDate(leg.actual_arrival || leg.planned_arrival)}
                    </span>
                  </div>
                </div>

                {/* DIST km & CO2 kg */}
                {(leg.distance_km != null || leg.co2_kg != null) && (
                  <div
                    className="flex items-center justify-between text-[11px] font-ui mt-1 pt-1 border-t tabular-nums"
                    style={{
                      borderColor: 'var(--border)',
                      color: 'var(--ink-muted)',
                    }}
                  >
                    {leg.distance_km != null && (
                      <span>Distance {Number(leg.distance_km).toLocaleString()} km</span>
                    )}
                    {leg.co2_kg != null && (
                      <span>CO₂ {Number(leg.co2_kg).toLocaleString()} kg</span>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default memo(ShipmentMilestoneTracker);
