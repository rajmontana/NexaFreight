'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Crosshair, RefreshCw, X } from 'lucide-react';
import { formatInr, usdToInr } from '@/lib/format/inr';
import ProvenanceBadge from './ProvenanceBadge';
import { AnimatedSheet } from '@/components/ui/animate';
import { useAuthStore } from '@/store/useAuthStore';
import {
  acknowledgeAlert,
  getAlerts,
  type Alert,
  type AlertSeverity,
  type AlertStatus,
} from '@/lib/nexafreight';
import type { AlertCenterProps } from '@/types/panels';

export type { AlertCenterProps };

const SEVERITY_ORDER: AlertSeverity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

function severityDotColor(severity: AlertSeverity): string {
  switch (severity) {
    case 'CRITICAL':
      return 'var(--status-crimson)';
    case 'HIGH':
      return 'var(--accent-ochre)';
    case 'MEDIUM':
      return 'var(--status-citrine)';
    default:
      return 'var(--accent-primary)';
  }
}

export default function AlertCenter({
  pollIntervalMs = 30_000,
  refreshKey = 0,
  onOpenInspector,
  onOpenOptions,
  onFlyTo,
  onOpenCountChange,
  onClose,
  embedded = false,
  compact = false,
  defaultOpen = false,
}: AlertCenterProps) {
  const { user } = useAuthStore();
  const canMutate = user?.role === 'ADMIN' || user?.role === 'OPERATOR';

  const [open, setOpen] = useState(embedded || defaultOpen);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [severityFilter, setSeverityFilter] = useState<AlertSeverity | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<AlertStatus | 'ALL'>('ALL');
  const [ackBusyId, setAckBusyId] = useState<string | null>(null);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [openTotalCount, setOpenTotalCount] = useState<number>(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await getAlerts({
        severity: severityFilter === 'ALL' ? undefined : severityFilter,
        status: statusFilter === 'ALL' ? undefined : statusFilter,
      });
      if (!mountedRef.current) return;
      setAlerts(data.alerts);
      setTotalCount(data.total ?? data.alerts.length);
      const nextOpenCount =
        data.open_count ?? data.alerts.filter((a) => a.status !== 'RESOLVED').length;
      setOpenTotalCount(nextOpenCount);
      onOpenCountChange?.(nextOpenCount);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [severityFilter, statusFilter, onOpenCountChange]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load, refreshKey, open]);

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
    if (!pollIntervalMs) return;
    const t = setInterval(() => void load(), pollIntervalMs);
    return () => clearInterval(t);
  }, [load, pollIntervalMs]);

  useEffect(() => {
    if (embedded || !open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (
        document.querySelector('[data-escape-layer="shortcuts"]') ||
        document.querySelector('[data-escape-layer="search"]') ||
        document.querySelector('[data-escape-layer="reroute"]') ||
        document.querySelector('[data-escape-layer="copilot"]')
      ) {
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [embedded, open]);

  const acknowledge = async (alertId: string) => {
    if (!canMutate) return;
    setAckBusyId(alertId);
    setError(null);
    try {
      await acknowledgeAlert(alertId, { user_id: user?.id ?? 1 });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAckBusyId(null);
    }
  };

  const counts = SEVERITY_ORDER.map((sev) => ({
    sev,
    count: alerts.filter((a) => a.severity === sev && a.status !== 'RESOLVED').length,
  })).filter((c) => c.count > 0);

  const openCount =
    openTotalCount || alerts.filter((a) => a.status !== 'RESOLVED').length;

  const handleClose = () => {
    if (embedded && onClose) {
      onClose();
    } else {
      setOpen(false);
    }
  };

  const panelContent = (
    <section
      data-escape-layer="alerts"
      aria-label="Alert center"
      className="flex flex-col h-full overflow-hidden"
      style={{ color: 'var(--ink-loud)' }}
    >
      {/* Header */}
      <header
        className="flex items-start justify-between gap-2 px-3.5 py-3 border-b flex-shrink-0"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border)',
        }}
      >
        <div className="flex flex-col gap-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="font-display text-[13px] font-semibold tracking-tight"
              style={{ color: 'var(--ink-loud)' }}
            >
              Alert Queue
            </span>
            {openCount > 0 && (
              <span
                className="px-1.5 py-0.5 rounded-[999px] font-mono text-[9.5px] font-semibold tabular-nums"
                style={{
                  backgroundColor: 'var(--accent-rose-fill)',
                  color: 'var(--status-crimson)',
                  border: '1px solid var(--accent-rose-border)',
                }}
              >
                {openCount} open
              </span>
            )}
          </div>
          <span
            className="font-ui text-[11px] truncate tabular-nums"
            style={{ color: 'var(--ink-muted)' }}
          >
            {(totalCount || alerts.length) > alerts.length
              ? `${openTotalCount} open · ${alerts.length} of ${totalCount} shown`
              : `${totalCount || alerts.length} total`}
            {counts.length > 0
              ? ` · ${counts.map((c) => `${c.sev.charAt(0) + c.sev.slice(1).toLowerCase()} ${c.count}`).join(' · ')}`
              : ''}
          </span>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close alert center"
          className="p-1 rounded-[4px] border border-transparent hover:border-[var(--border)] transition-colors cursor-pointer"
          style={{ color: 'var(--ink-muted)' }}
        >
          <X className="w-4 h-4" />
        </button>
      </header>

      {/* Filter controls */}
      <div
        className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b flex-shrink-0"
        style={{
          backgroundColor: 'var(--surface-raised)',
          borderColor: 'var(--border)',
        }}
      >
        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value as AlertSeverity | 'ALL')}
          aria-label="Filter by severity"
          className="rounded-[4px] border px-2 py-1 font-mono text-[10.5px] cursor-pointer focus:outline-none"
          style={{
            backgroundColor: 'var(--surface-solid)',
            borderColor: 'var(--border)',
            color: 'var(--ink-loud)',
          }}
        >
          <option value="ALL">All severities</option>
          {SEVERITY_ORDER.map((sev) => (
            <option key={sev} value={sev}>
              {sev}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as AlertStatus | 'ALL')}
          aria-label="Filter by status"
          className="rounded-[4px] border px-2 py-1 font-mono text-[10.5px] cursor-pointer focus:outline-none"
          style={{
            backgroundColor: 'var(--surface-solid)',
            borderColor: 'var(--border)',
            color: 'var(--ink-loud)',
          }}
        >
          <option value="ALL">All statuses</option>
          <option value="OPEN">OPEN</option>
          <option value="ACKNOWLEDGED">ACKNOWLEDGED</option>
          <option value="RESOLVED">RESOLVED</option>
        </select>

        <button
          type="button"
          onClick={() => void load()}
          aria-label="Refresh alerts"
          className="ml-auto inline-flex items-center gap-1 rounded-[6px] border px-2.5 py-1 font-ui text-[11.5px] font-medium cursor-pointer transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
          style={{
            backgroundColor: 'var(--surface-solid)',
            borderColor: 'var(--border)',
            color: 'var(--accent-primary)',
          }}
        >
          <RefreshCw className="w-3 h-3" aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Role notice for viewers */}
      {!canMutate && (
        <div
          className="px-3 py-1.5 border-b font-ui text-[11px]"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border)',
            color: 'var(--ink-muted)',
          }}
        >
          Read-only view — Operator or Admin role required to acknowledge or reroute.
        </div>
      )}

      {/* Status banners */}
      {error && (
        <div
          role="alert"
          className="px-3 py-2 border-b font-ui text-[11.5px] flex items-center justify-between gap-2"
          style={{
            borderColor: 'var(--border)',
            color: 'var(--status-crimson)',
            backgroundColor: 'var(--accent-rose-fill)',
          }}
        >
          <span className="truncate">Failed to load alerts: {error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="shrink-0 underline font-medium cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {loading && !error && (
        <div
          className="px-3.5 py-6 text-center font-ui text-[12px]"
          style={{ color: 'var(--ink-muted)' }}
        >
          Loading queue…
        </div>
      )}

      {!loading && error == null && alerts.length === 0 && (
        <div
          className="px-3.5 py-8 text-center font-ui text-[12px]"
          style={{ color: 'var(--ink-muted)' }}
        >
          No alerts match the current filter.
        </div>
      )}

      {/* Unboxed hairline alert list */}
      <ul className="list-none m-0 p-0 overflow-y-auto flex-1">
        {alerts.map((alert) => {
          const dotColor = severityDotColor(alert.severity);
          return (
            <li
              key={alert.id}
              onClick={() => onFlyTo?.(alert.shipment_id)}
              className={`px-3.5 py-3 border-b flex flex-col gap-1.5 transition-colors hover:bg-[var(--surface-raised)] ${onFlyTo ? 'cursor-pointer' : ''}`}
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="flex items-center gap-2">
                <span
                  className="w-2 h-2 rounded-full flex-shrink-0"
                  style={{ backgroundColor: dotColor }}
                  aria-hidden="true"
                />
                <span
                  className="font-ui text-[11px] font-semibold"
                  style={{ color: dotColor }}
                >
                  {alert.severity.charAt(0) + alert.severity.slice(1).toLowerCase()}
                </span>
                <span
                  className="font-ui text-[10.5px]"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  {alert.status.charAt(0) + alert.status.slice(1).toLowerCase()}
                </span>
                <span
                  className="ml-auto font-display text-[13px] font-semibold tabular-nums"
                  style={{ color: 'var(--ink-loud)' }}
                >
                  {formatInr(usdToInr(alert.financial_exposure))}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span
                  className="font-ui text-[12px] font-medium truncate"
                  style={{ color: 'var(--ink-body)' }}
                >
                  {alert.disruption_type
                    ? alert.disruption_type.replaceAll('_', ' ')
                    : 'DISRUPTION'}
                </span>
                <span
                  className="font-mono text-[10px] tabular-nums flex-shrink-0"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  {String(alert.shipment_id).slice(0, 8).toUpperCase()}
                </span>
              </div>

              <div className="flex items-center gap-1.5 mt-1">
                <ProvenanceBadge provenance={alert.provenance} size="xs" />

                <div className="ml-auto flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  {onFlyTo && (
                    <button
                      type="button"
                      onClick={() => onFlyTo(alert.shipment_id)}
                      title="Fly camera to shipment on map"
                      aria-label={`Locate shipment ${String(alert.shipment_id).slice(0, 8)}`}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border font-ui text-[11px] font-medium cursor-pointer transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                      style={{
                        backgroundColor: 'transparent',
                        borderColor: 'var(--border)',
                        color: 'var(--ink-loud)',
                      }}
                    >
                      <Crosshair className="w-3 h-3" aria-hidden="true" />
                      <span>Locate</span>
                    </button>
                  )}
                  {onOpenInspector && (
                    <button
                      type="button"
                      onClick={() => onOpenInspector(alert.shipment_id)}
                      className="px-2 py-0.5 rounded-[4px] border font-ui text-[11px] font-medium cursor-pointer transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                      style={{
                        backgroundColor: 'transparent',
                        borderColor: 'var(--border)',
                        color: 'var(--ink-loud)',
                      }}
                    >
                      Inspect
                    </button>
                  )}
                  {onOpenOptions && (
                    <button
                      type="button"
                      onClick={() => onOpenOptions(alert.id)}
                      className="px-2 py-0.5 rounded-[4px] border font-ui text-[11px] font-medium cursor-pointer transition-colors hover:border-[var(--status-jade)] hover:text-[var(--status-jade)]"
                      style={{
                        backgroundColor: 'transparent',
                        borderColor: 'var(--border)',
                        color: 'var(--ink-loud)',
                      }}
                    >
                      Options
                    </button>
                  )}
                  {alert.status === 'OPEN' && (
                    <button
                      type="button"
                      onClick={() => void acknowledge(alert.id)}
                      disabled={!canMutate || ackBusyId === alert.id}
                      title={
                        !canMutate
                          ? 'Operator/Admin role required to acknowledge alerts'
                          : 'Acknowledge alert'
                      }
                      className="px-2 py-0.5 rounded-[4px] border font-ui text-[11px] font-medium transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                      style={{
                        backgroundColor: 'transparent',
                        borderColor: 'var(--border)',
                        color: 'var(--ink-loud)',
                      }}
                    >
                      {ackBusyId === alert.id ? 'Ack…' : 'Ack'}
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );

  if (embedded) {
    return panelContent;
  }

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open alert center"
          className="absolute top-[60px] right-3 z-[1060] inline-flex items-center gap-2 px-3 py-1.5 rounded-[7px] border font-ui text-[12px] font-medium cursor-pointer transition-colors"
          style={{
            backgroundColor: 'var(--surface-solid)',
            borderColor: openCount > 0 ? 'var(--status-crimson)' : 'var(--border)',
            color: openCount > 0 ? 'var(--status-crimson)' : 'var(--ink-loud)',
            boxShadow: 'var(--shadow-editorial)',
          }}
        >
          <Bell className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Alerts</span>
          {openCount > 0 && (
            <span
              className="px-1.5 py-0.5 rounded-[999px] text-[10px] leading-none font-bold tabular-nums text-white"
              style={{ backgroundColor: 'var(--status-crimson)' }}
            >
              {openCount}
            </span>
          )}
        </button>
      )}

      <AnimatedSheet
        open={open}
        onClose={() => setOpen(false)}
        side="right"
        widthClassName={compact ? 'w-[300px] max-w-[95vw]' : 'w-[360px] max-w-[95vw]'}
        ariaLabel="Alert center"
        zIndexClassName="z-[1065]"
      >
        {panelContent}
      </AnimatedSheet>
    </>
  );
}
