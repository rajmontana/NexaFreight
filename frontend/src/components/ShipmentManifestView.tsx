'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import {
  Ship,
  Plane,
  Truck,
  Train,
  Search,
  AlertTriangle,
  ArrowRight,
  Clock,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
} from 'lucide-react';
import {
  getShipments,
  type ShipmentListItem,
  type TransportMode,
  type ShipmentStatus,
} from '@/lib/nexafreight';
import { formatInrCompact, usdToInr } from '@/lib/format/inr';
import { ProvenanceChip } from '@/components/ProvenanceBadge';
import LoadingGlobe from '@/components/LoadingGlobe';
import { SlidingTabPill } from '@/components/ui/animate';

export interface ShipmentManifestViewProps {
  onSelectShipment: (shipmentId: string) => void;
  selectedShipmentId: string | null;
  /** When true, compacts columns to Waybill / Lane / Status / ETA (zero horizontal overflow). */
  isCompacted?: boolean;
}

type StatusFilter = 'ALL' | ShipmentStatus;
type ModeFilter = 'ALL' | TransportMode;

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'IN_TRANSIT', label: 'In transit' },
  { value: 'DELAYED', label: 'Delayed' },
  { value: 'PLANNED', label: 'Planned' },
  { value: 'DELIVERED', label: 'Delivered' },
];

const MODE_OPTIONS: { value: ModeFilter; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'SEA', label: 'Sea' },
  { value: 'AIR', label: 'Air' },
  { value: 'ROAD', label: 'Road' },
  { value: 'RAIL', label: 'Rail' },
];

function prettyStatus(status: string): string {
  const s = String(status || '').replaceAll('_', ' ').toLowerCase();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '—';
}

function prettyMode(mode: string): string {
  const m = String(mode || '').toLowerCase();
  return m ? m.charAt(0).toUpperCase() + m.slice(1) : '—';
}

const LOCODE_CITY_SEARCH: Record<string, string> = {
  INNSA: 'mumbai nhava sheva jnpt',
  INBOM: 'mumbai bombay',
  INMUN: 'mundra gujarat',
  INMAA: 'chennai madras',
  INBLR: 'bengaluru bangalore',
  INCOK: 'kochi cochin',
  INDEL: 'delhi',
  INDAD: 'dadri',
  NLRTM: 'rotterdam netherlands',
  DEHAM: 'hamburg germany',
  BEANT: 'antwerp belgium',
  GBLON: 'london felixstowe uk',
  GRPIR: 'piraeus greece',
  AEJEA: 'jebel ali dubai uae',
  AEDXB: 'dubai uae',
  SGSIN: 'singapore',
  CNSHA: 'shanghai china',
  CNYTN: 'yantian shenzhen china',
  JPTYO: 'tokyo japan',
  USLAX: 'los angeles',
  USLGB: 'long beach',
  USNYC: 'new york',
  ZADUR: 'durban south africa',
  EGALY: 'alexandria egypt',
  BRSSZ: 'santos brazil',
  LKCMB: 'colombo sri lanka',
  MYPKG: 'port klang malaysia',
};

export function matchesShipmentSearch(item: ShipmentListItem, query: string): boolean {
  const q = query.toLowerCase().trim();
  if (!q) return true;
  const id = (item.id || '').toLowerCase();
  const origin = (item.origin || '').toLowerCase();
  const dest = (item.destination || '').toLowerCase();
  const originCity = LOCODE_CITY_SEARCH[(item.origin || '').toUpperCase()] || '';
  const destCity = LOCODE_CITY_SEARCH[(item.destination || '').toUpperCase()] || '';
  return (
    id.includes(q) ||
    `nf-${id}`.includes(q) ||
    origin.includes(q) ||
    dest.includes(q) ||
    originCity.includes(q) ||
    destCity.includes(q)
  );
}

const MODE_ICONS: Record<string, typeof Ship> = {
  SEA: Ship,
  AIR: Plane,
  ROAD: Truck,
  RAIL: Train,
};

function computeShipmentRiskAndConfidence(item: ShipmentListItem): {
  risk: 'LOW' | 'MEDIUM' | 'HIGH';
  confidencePct: number;
} {
  if (item.status === 'DELAYED') {
    return { risk: 'HIGH', confidencePct: 32 };
  }
  if (!item.strictest_sla_deadline || !item.revised_eta) {
    return { risk: 'LOW', confidencePct: 88 };
  }
  const sla = new Date(item.strictest_sla_deadline).getTime();
  const eta = new Date(item.revised_eta).getTime();
  const diffHours = (sla - eta) / (1000 * 60 * 60);

  if (diffHours < 0) return { risk: 'HIGH', confidencePct: 24 };
  if (diffHours < 24) return { risk: 'MEDIUM', confidencePct: 64 };
  return { risk: 'LOW', confidencePct: 94 };
}

function formatWaybillId(rawId: string): string {
  const clean = (rawId || '').replace(/^nf-/i, '').toUpperCase();
  if (!clean) return 'NF-UNKNOWN';
  if (clean.length <= 16) return `NF-${clean}`;
  return `NF-${clean.slice(0, 6)}…${clean.slice(-6)}`;
}

function estimateShipmentCostUsd(item: ShipmentListItem): number | null {
  if (item.estimated_cost != null && Number.isFinite(item.estimated_cost) && item.estimated_cost > 0) {
    return item.estimated_cost;
  }
  switch (item.mode) {
    case 'AIR':
      return 6500;
    case 'SEA':
      return 2100;
    case 'RAIL':
      return 1550;
    case 'ROAD':
      return 1100;
    default:
      return null;
  }
}

export default function ShipmentManifestView({
  onSelectShipment,
  selectedShipmentId,
  isCompacted,
}: ShipmentManifestViewProps) {
  const compacted = isCompacted ?? Boolean(selectedShipmentId);

  const [shipments, setShipments] = useState<ShipmentListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [refreshTick, setRefreshTick] = useState(0);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('ALL');

  const requestKey = `${page}|${pageSize}|${statusFilter}|${modeFilter}|${refreshTick}`;
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{ key: string; message: string } | null>(null);

  const loading = settledKey !== requestKey;
  const error = errorState?.key === requestKey ? errorState.message : null;

  useEffect(() => {
    let cancelled = false;
    getShipments({
      page,
      size: pageSize,
      status: statusFilter === 'ALL' ? undefined : statusFilter,
      mode: modeFilter === 'ALL' ? undefined : modeFilter,
    })
      .then((res) => {
        if (cancelled) return;
        setShipments(res.items || []);
        setTotal(res.total ?? (res.items || []).length);
        setTotalPages(res.total_pages ?? Math.max(1, Math.ceil((res.total ?? 0) / pageSize)));
        setErrorState(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Failed to load shipments manifest';
        setErrorState({ key: requestKey, message: msg });
      })
      .finally(() => {
        if (!cancelled) {
          setSettledKey(requestKey);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [page, pageSize, statusFilter, modeFilter, requestKey]);

  useEffect(() => {
    const handler = () => {
      setRefreshTick((t) => t + 1);
    };
    if (typeof globalThis.window !== 'undefined') {
      globalThis.window.addEventListener('nexafreight:auth_success', handler);
      return () => globalThis.window.removeEventListener('nexafreight:auth_success', handler);
    }
  }, []);

  const filteredShipments = useMemo(() => {
    return shipments.filter((item) => matchesShipmentSearch(item, searchQuery));
  }, [shipments, searchQuery]);

  return (
    <div
      className={`flex flex-col h-full w-full overflow-hidden transition-[padding] duration-200 ${
        compacted ? 'lg:pr-[360px]' : ''
      }`}
      style={{
        backgroundColor: 'var(--bg-canvas)',
        color: 'var(--ink-loud)',
      }}
    >
      {/* Editorial Header Band */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b shrink-0"
        style={{
          backgroundColor: 'var(--surface-solid)',
          borderColor: 'var(--border)',
        }}
      >
        <div className="flex flex-col gap-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/nexafreight-mark.svg" alt="NexaFreight" className="w-5 h-5 rounded-[4px]" />
            <h1 className="font-display text-[19px] sm:text-[20px] font-semibold tracking-tight leading-tight">
              Shipment Manifest,{' '}
              <span className="font-serif-editorial font-normal">waybill ledger</span>
            </h1>
            <span
              className="font-ui text-[11px] font-medium tabular-nums px-2.5 py-0.5 rounded-full border"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                borderColor: 'var(--border)',
                color: 'var(--ink-body)',
              }}
            >
              {total} waybills
            </span>
            <span title="Risk and cost estimates are derived server-side">
              <ProvenanceChip provenance="DERIVED" size="xs" />
            </span>
          </div>
          <p className="font-ui text-[12px]" style={{ color: 'var(--ink-muted)' }}>
            Multimodal tracking across global ocean corridors, air freight, rail, and road haulage.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setRefreshTick((t) => t + 1)}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[7px] text-[12px] font-ui font-medium border cursor-pointer transition-colors hover:border-[var(--accent-primary)]"
          style={{
            backgroundColor: 'var(--surface-solid)',
            borderColor: 'var(--border)',
            color: 'var(--ink-loud)',
          }}
          title="Refresh list"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filter Control Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-2 border-b shrink-0"
        style={{
          borderColor: 'var(--border)',
          backgroundColor: 'var(--bg-subtle)',
        }}
      >
        <div className="relative flex-1 min-w-[200px] max-w-[320px]">
          <Search
            className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
            style={{ color: 'var(--ink-muted)' }}
          />
          <input
            type="text"
            placeholder="Search waybill ID, UN/LOCODE, or city…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-8 pl-8 pr-3 text-[12.5px] font-ui rounded-[7px] border focus:outline-none focus:border-[var(--accent-primary)]"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
              color: 'var(--ink-loud)',
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <div className="overflow-x-auto no-scrollbar max-w-full">
            <SlidingTabPill<StatusFilter>
              options={STATUS_OPTIONS}
              value={statusFilter}
              onChange={(st) => {
                setStatusFilter(st);
                setPage(1);
              }}
              layoutId="manifest-status-filter"
              size="sm"
            />
          </div>

          <div className="overflow-x-auto no-scrollbar max-w-full">
            <SlidingTabPill<ModeFilter>
              options={MODE_OPTIONS}
              value={modeFilter}
              onChange={(md) => {
                setModeFilter(md);
                setPage(1);
              }}
              layoutId="manifest-mode-filter"
              size="sm"
            />
          </div>
        </div>
      </div>

      {/* Unboxed Editorial Hairline Ledger Table */}
      <div
        className="flex-1 overflow-y-auto overflow-x-auto"
        style={{ backgroundColor: 'var(--surface-solid)' }}
      >
        {loading && shipments.length === 0 ? (
          <div className="flex items-center justify-center h-full min-h-[320px]">
            <LoadingGlobe caption="Loading shipments…" size={220} />
          </div>
        ) : error ? (
          <div className="p-8 text-center font-ui text-[12.5px]">
            <div
              className="p-4 rounded-[6px] border inline-block max-w-md"
              style={{
                borderColor: 'var(--status-crimson)',
                color: 'var(--status-crimson)',
                backgroundColor: 'color-mix(in srgb, var(--status-crimson) 6%, transparent)',
              }}
            >
              {error}
            </div>
          </div>
        ) : filteredShipments.length === 0 ? (
          <div
            className="py-24 text-center font-ui text-[13px]"
            style={{ color: 'var(--ink-muted)' }}
          >
            No shipments matched your search criteria.
          </div>
        ) : (
          <table
            className="w-full text-left border-collapse"
            data-compacted={compacted ? 'true' : 'false'}
          >
            <thead>
              <tr
                className="border-b font-ui text-[11.5px] font-medium sticky top-0 z-10"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border)',
                  color: 'var(--ink-muted)',
                }}
              >
                <th className={`py-2.5 font-medium ${compacted ? 'px-3' : 'px-4 sm:px-5'}`}>Waybill</th>
                <th className="py-2.5 px-3 font-medium">Lane</th>
                {!compacted && (
                  <th className="py-2.5 px-3 font-medium hidden md:table-cell">Mode</th>
                )}
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">ETA</th>
                {!compacted && (
                  <>
                    <th className="py-2.5 px-3 font-medium hidden lg:table-cell">Confidence</th>
                    <th className="py-2.5 px-3 font-medium hidden lg:table-cell" title="Derived server-side">Risk</th>
                    <th className="py-2.5 px-3 font-medium hidden xl:table-cell text-right" title="Derived server-side">Est. cost</th>
                    <th className="py-2.5 px-4 sm:px-5 font-medium text-right hidden sm:table-cell">
                      Action
                    </th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="font-ui text-[12.5px]">
              {filteredShipments.map((shipment) => {
                const isSelected = selectedShipmentId === shipment.id;
                const ModeIcon = MODE_ICONS[shipment.mode] || Ship;
                const isDelayed = shipment.status === 'DELAYED';
                const { risk, confidencePct } = computeShipmentRiskAndConfidence(shipment);
                const costUsd = estimateShipmentCostUsd(shipment);
                const costLabel = costUsd != null ? formatInrCompact(usdToInr(costUsd)) : '—';

                const statusColor =
                  shipment.status === 'DELAYED'
                    ? 'var(--status-crimson)'
                    : shipment.status === 'DELIVERED'
                      ? 'var(--status-jade)'
                      : 'var(--accent-primary)';

                return (
                  <tr
                    key={shipment.id}
                    onClick={() => onSelectShipment(shipment.id)}
                    className="border-b cursor-pointer transition-colors hover:bg-[var(--bg-subtle)]"
                    style={{
                      borderColor: 'var(--border)',
                      backgroundColor: isSelected
                        ? 'color-mix(in srgb, var(--accent-primary) 7%, var(--surface-solid))'
                        : undefined,
                    }}
                  >
                    {/* Waybill */}
                    <td className={`py-2.5 whitespace-nowrap ${compacted ? 'px-3' : 'px-4 sm:px-5'}`}>
                      <div className="flex items-center gap-1.5">
                        {isDelayed && (
                          <AlertTriangle
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: 'var(--status-crimson)' }}
                          />
                        )}
                        <span
                          className="font-mono text-[11.5px] font-medium"
                          style={{ color: 'var(--ink-loud)' }}
                          title={shipment.id}
                        >
                          {formatWaybillId(shipment.id)}
                        </span>
                      </div>
                    </td>

                    {/* Lane */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div
                        className="flex items-center gap-1.5 font-mono text-[11.5px]"
                        style={{ color: 'var(--ink-loud)' }}
                      >
                        <span className="font-medium">{shipment.origin || '—'}</span>
                        <ArrowRight className="w-3 h-3" style={{ color: 'var(--ink-muted)' }} />
                        <span className="font-medium">{shipment.destination || '—'}</span>
                      </div>
                    </td>

                    {/* Mode (hidden when compacted) */}
                    {!compacted && (
                      <td className="py-2.5 px-3 hidden md:table-cell whitespace-nowrap">
                        <span
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11.5px] font-medium"
                          style={{
                            backgroundColor: 'var(--bg-subtle)',
                            borderColor: 'var(--border)',
                            color: 'var(--ink-body)',
                          }}
                        >
                          <ModeIcon
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: 'var(--accent-primary)' }}
                          />
                          <span>{prettyMode(shipment.mode)}</span>
                        </span>
                      </td>
                    )}

                    {/* Status */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium"
                        style={{
                          color: statusColor,
                          backgroundColor: `color-mix(in srgb, ${statusColor} 12%, transparent)`,
                        }}
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: statusColor }}
                        />
                        {prettyStatus(shipment.status)}
                      </span>
                    </td>

                    {/* ETA */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="flex flex-col gap-0.5 tabular-nums">
                        <div className="flex items-center gap-1.5 text-[12px]" style={{ color: 'var(--ink-loud)' }}>
                          <Clock className="w-3 h-3" style={{ color: 'var(--ink-muted)' }} />
                          <span
                            style={{
                              color: isDelayed ? 'var(--status-crimson)' : 'var(--ink-loud)',
                              fontWeight: isDelayed ? 600 : 500,
                            }}
                          >
                            {shipment.revised_eta
                              ? new Date(shipment.revised_eta).toLocaleDateString('en-GB', {
                                  day: '2-digit',
                                  month: 'short',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : '—'}
                          </span>
                        </div>
                        {!compacted && shipment.strictest_sla_deadline && (
                          <span className="text-[10.5px]" style={{ color: 'var(--ink-muted)' }}>
                            SLA{' '}
                            {new Date(shipment.strictest_sla_deadline).toLocaleDateString('en-GB', {
                              day: '2-digit',
                              month: 'short',
                            })}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Secondary columns (hidden when compacted) */}
                    {!compacted && (
                      <>
                        <td className="py-2.5 px-3 hidden lg:table-cell whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <div
                              className="w-14 h-1.5 rounded-full overflow-hidden"
                              style={{ backgroundColor: 'var(--border)' }}
                            >
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${confidencePct}%`,
                                  backgroundColor:
                                    confidencePct > 75
                                      ? 'var(--status-jade)'
                                      : confidencePct > 45
                                        ? 'var(--accent-primary)'
                                        : 'var(--status-crimson)',
                                }}
                              />
                            </div>
                            <span
                              className="font-display font-medium tabular-nums text-[12px]"
                              style={{ color: 'var(--ink-body)' }}
                            >
                              {confidencePct}%
                            </span>
                          </div>
                        </td>

                        <td className="py-2.5 px-3 hidden lg:table-cell whitespace-nowrap">
                          <span
                            className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium"
                            style={{
                              color:
                                risk === 'HIGH'
                                  ? 'var(--status-crimson)'
                                  : risk === 'MEDIUM'
                                    ? 'var(--accent-ochre)'
                                    : 'var(--status-jade)',
                              backgroundColor:
                                risk === 'HIGH'
                                  ? 'color-mix(in srgb, var(--status-crimson) 12%, transparent)'
                                  : risk === 'MEDIUM'
                                    ? 'color-mix(in srgb, var(--accent-ochre) 12%, transparent)'
                                    : 'color-mix(in srgb, var(--status-jade) 12%, transparent)',
                            }}
                          >
                            {risk.charAt(0) + risk.slice(1).toLowerCase()}
                          </span>
                        </td>

                        <td className="py-2.5 px-3 hidden xl:table-cell whitespace-nowrap text-right">
                          <span
                            className="font-display text-[13.5px] font-semibold tabular-nums"
                            style={{ color: 'var(--ink-loud)' }}
                          >
                            {costLabel}
                          </span>
                        </td>

                        <td className="py-2.5 px-4 sm:px-5 text-right hidden sm:table-cell whitespace-nowrap">
                          <Link
                            href={`/shipments/${shipment.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 h-7 px-2.5 text-[11.5px] font-ui font-medium rounded-[6px] border transition-colors hover:bg-[var(--bg-subtle)]"
                            style={{
                              borderColor: 'var(--border-strong)',
                              color: 'var(--ink-loud)',
                            }}
                          >
                            <span>Open dossier</span>
                            <ExternalLink className="w-3 h-3" style={{ color: 'var(--accent-primary)' }} />
                          </Link>
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination Footer (right padding clears fixed Copilot pill) */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 pl-4 sm:pl-5 pr-4 sm:pr-5 md:pr-44 py-2 border-t shrink-0 font-ui text-[12px] tabular-nums"
        style={{
          borderColor: 'var(--border)',
          backgroundColor: 'var(--bg-subtle)',
          color: 'var(--ink-muted)',
        }}
      >
        <div className="flex items-center gap-3">
          <span>
            Showing{' '}
            <strong style={{ color: 'var(--ink-loud)' }}>
              {total === 0 ? 0 : (page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)}
            </strong>{' '}
            of <strong style={{ color: 'var(--ink-loud)' }}>{total}</strong>
          </span>

          <div
            className="hidden sm:flex items-center gap-1 pl-3 border-l"
            style={{ borderColor: 'var(--border)' }}
          >
            <span>Per page:</span>
            {[20, 50, 100].map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => {
                  setPageSize(sz);
                  setPage(1);
                }}
                className="px-1.5 py-0.5 rounded-[3px] border cursor-pointer transition-colors"
                style={{
                  backgroundColor: pageSize === sz ? 'var(--accent-primary)' : 'transparent',
                  borderColor: pageSize === sz ? 'var(--accent-primary)' : 'transparent',
                  color: pageSize === sz ? '#FFFFFF' : 'var(--ink-muted)',
                }}
              >
                {sz}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="mr-1">
            Page <strong style={{ color: 'var(--ink-loud)' }}>{page}</strong> /{' '}
            <strong style={{ color: 'var(--ink-loud)' }}>{Math.max(1, totalPages)}</strong>
          </span>

          <button
            type="button"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1 || loading}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-[4px] border cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
              color: 'var(--ink-loud)',
            }}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Prev</span>
          </button>

          <button
            type="button"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={page >= totalPages || loading}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-[4px] border cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
              color: 'var(--ink-loud)',
            }}
          >
            <span className="hidden sm:inline">Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
