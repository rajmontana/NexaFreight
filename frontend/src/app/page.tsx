'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Layers,
  Search,
  Globe,
  Map as MapIcon,
  Bell,
  RotateCcw,
  ShieldAlert,
  ArrowUpRight,
  Clock,
  Crosshair,
} from 'lucide-react';
import { useAuthStore } from '@/store/useAuthStore';
import { useTheme } from '@/store/useThemeStore';
import {
  DEFAULT_ACTIVE_LAYERS,
  type LayerToggleKey,
  type MapProjection,
  type TransportModeFilter,
} from '@/types/panels';
import { getAlerts, getAlertOptions, approveAlertOption } from '@/lib/nexafreight/client';
import type { Alert, RerouteOption } from '@/lib/nexafreight/types';
import { formatInrCompact, usdToInr } from '@/lib/format/inr';
import {
  AnimatedDialog,
  AnimatedSheet,
  SlidingTabPill,
  SPRING_SNAPPY,
} from '@/components/ui/animate';
import { useReducedMotionPref } from '@/hooks/useReducedMotionPref';
import SearchBar from '@/components/SearchBar';
import ScaleBar from '@/components/ScaleBar';
import ErrorBoundary from '@/components/ErrorBoundary';
import KpiBand from '@/components/KpiBand';
import FeedHealthIndicator from '@/components/FeedHealthIndicator';
import ShipmentInspectorPanel from '@/components/ShipmentInspectorPanel';
import AlertCenter from '@/components/AlertCenter';
import RerouteOptions from '@/components/RerouteOptions';
import LoadingGlobe from '@/components/LoadingGlobe';
import type { GlobeMapEntityClick } from '@/components/map/GlobeMap';

const GlobeMap = dynamic(() => import('@/components/map/GlobeMap'), { ssr: false });
const LayerPanel = dynamic(() => import('@/components/LayerPanel'));

function ZuluClock() {
  const [time, setTime] = useState('--:--:--Z');
  useEffect(() => {
    const update = () => {
      const now = new Date();
      setTime(
        `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}:${String(now.getUTCSeconds()).padStart(2, '0')} UTC`
      );
    };
    update();
    const iv = setInterval(update, 1000);
    return () => clearInterval(iv);
  }, []);
  return (
    <span
      className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium tabular-nums whitespace-nowrap"
      style={{ color: 'var(--ink-body)' }}
    >
      <Clock className="w-3 h-3" style={{ color: 'var(--ink-muted)' }} />
      {time}
    </span>
  );
}

function ControlTower() {
  const router = useRouter();
  const { isAuthenticated, isHydrated, user } = useAuthStore();
  const { theme } = useTheme();
  const reduced = useReducedMotionPref();
  const isViewer = user?.role === 'VIEWER';

  useEffect(() => {
    if (isHydrated && !isAuthenticated) {
      router.replace('/login');
    }
  }, [isHydrated, isAuthenticated, router]);

  const [projection, setProjection] = useState<MapProjection>('globe');
  const [webglFallback, setWebglFallback] = useState(false);
  const [activeLayers, setActiveLayers] = useState<Record<string, boolean>>({
    ...DEFAULT_ACTIVE_LAYERS,
  });
  const [layerCounts, setLayerCounts] = useState<Partial<Record<LayerToggleKey, number>>>({});
  const [entityCount, setEntityCount] = useState(0);
  const [mapView, setMapView] = useState({ zoom: 1.85, latitude: 20 });
  const [coords, setCoords] = useState<{ lat: number; lng: number }>({ lat: 18.95, lng: 72.95 });
  const [flyToLocation, setFlyToLocation] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    ts: number;
  } | null>(null);
  const [focusTarget, setFocusTarget] = useState<{
    shipmentId: string;
    ts: number;
  } | null>(null);

  const [modeFilter, setModeFilter] = useState<TransportModeFilter>('ALL');

  const [showLayers, setShowLayers] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showAlertsDrawer, setShowAlertsDrawer] = useState(false);
  const [activeAlertIdForOptions, setActiveAlertIdForOptions] = useState<string | null>(null);
  const [selectedShipmentId, setSelectedShipmentId] = useState<string | null>(null);
  const [opsVersion, setOpsVersion] = useState(0);

  const [openAlerts, setOpenAlerts] = useState<Alert[]>([]);
  const [openAlertTotal, setOpenAlertTotal] = useState<number>(0);
  const [alertsLoaded, setAlertsLoaded] = useState(false);
  const [inlineOptions, setInlineOptions] = useState<RerouteOption[]>([]);
  const [inlineOptionsLoading, setInlineOptionsLoading] = useState(false);
  const [selectedOptionKey, setSelectedOptionKey] = useState<string | null>(null);
  const [inlineExecuting, setInlineExecuting] = useState(false);
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);
  const cachedAlertOptionsRef = useRef<{ opsVersion: number; alertId: string } | null>(null);

  const loadAlertsSummary = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const res = await getAlerts({ status: 'OPEN', limit: 10 });
      const list = res?.alerts ?? [];
      setOpenAlerts(list);
      setOpenAlertTotal(res?.open_count ?? res?.total ?? list.length);
      setAlertsLoaded(true);
      if (!list[0]?.id) {
        setInlineOptions([]);
        setSelectedOptionKey(null);
        cachedAlertOptionsRef.current = null;
      } else if (cachedAlertOptionsRef.current?.alertId !== list[0].id || cachedAlertOptionsRef.current?.opsVersion !== opsVersion) {
        // Do NOT run the expensive 20s+ route planner passively on page mount;
        // reset stale options so user can load them explicitly on click.
        setInlineOptions([]);
        setSelectedOptionKey(null);
      }
    } catch {
      // Keep previous list on transient error
    }
  }, [isAuthenticated, opsVersion]);

  const loadTopAlertOptions = useCallback(async () => {
    const topAlertId = openAlerts[0]?.id;
    if (!topAlertId) return;
    setInlineOptionsLoading(true);
    setInlineNotice(null);
    try {
      const optRes = await getAlertOptions(topAlertId);
      const opts = optRes?.options ?? [];
      setInlineOptions(opts);
      const rec = opts.find((o) => o.recommended) ?? opts[0];
      if (rec) setSelectedOptionKey(rec.option_key);
      cachedAlertOptionsRef.current = { opsVersion, alertId: topAlertId };
    } catch (err) {
      setInlineOptions([]);
      setInlineNotice(err instanceof Error ? err.message : 'Unable to compute reroute options');
    } finally {
      setInlineOptionsLoading(false);
    }
  }, [openAlerts, opsVersion]);

  useEffect(() => {
    const t = setTimeout(() => void loadAlertsSummary(), 0);
    const iv = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        void loadAlertsSummary();
      }
    }, 120_000);
    return () => {
      clearTimeout(t);
      clearInterval(iv);
    };
  }, [loadAlertsSummary]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'k' || e.key.toLowerCase() === 'f')) {
        e.preventDefault();
        setShowSearch(true);
        return;
      }

      if (e.key === 'Escape') {
        if (showSearch) {
          setShowSearch(false);
        } else if (activeAlertIdForOptions) {
          setActiveAlertIdForOptions(null);
        } else if (selectedShipmentId) {
          setSelectedShipmentId(null);
        } else if (showAlertsDrawer) {
          setShowAlertsDrawer(false);
        } else if (showLayers) {
          setShowLayers(false);
        }
        return;
      }

      if (typing) return;
      const k = e.key.toLowerCase();
      if (k === 'l') {
        setShowLayers((v) => !v);
      } else if (k === 's') {
        e.preventDefault();
        setShowSearch(true);
      } else if (k === 'r') {
        setFlyToLocation({ lat: 20, lng: 54, zoom: 1.85, ts: Date.now() });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showSearch, activeAlertIdForOptions, selectedShipmentId, showAlertsDrawer, showLayers]);

  const handleEntityClick = useCallback((entity: GlobeMapEntityClick | null) => {
    if (entity?.shipmentId) {
      setSelectedShipmentId(entity.shipmentId);
    }
  }, []);

  const handleFlyToShipment = useCallback((shipmentId: string) => {
    setShowAlertsDrawer(false);
    setFocusTarget({ shipmentId, ts: Date.now() });
    setSelectedShipmentId(shipmentId);
  }, []);

  const handleInlineApprove = async () => {
    const topAlert = openAlerts[0];
    if (!topAlert || !selectedOptionKey || isViewer) return;
    setInlineExecuting(true);
    setInlineNotice(null);
    try {
      await approveAlertOption(topAlert.id, selectedOptionKey);
      setInlineNotice('Reroute approved & executed.');
      setOpsVersion((v) => v + 1);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Approval failed';
      setInlineNotice(msg);
    } finally {
      setInlineExecuting(false);
    }
  };

  const topAlert = openAlerts[0] ?? null;
  const openCount = openAlertTotal || openAlerts.length;
  const openCountBadge = openCount > 99 ? '99+' : String(openCount);

  const modeFilterOptions: Array<{ value: TransportModeFilter; label: string }> = [
    { value: 'ALL', label: 'All' },
    { value: 'SEA', label: 'Sea' },
    { value: 'AIR', label: 'Air' },
    { value: 'ROAD', label: 'Road' },
    { value: 'RAIL', label: 'Rail' },
  ];

  const projectionOptions: Array<{
    value: MapProjection;
    label: React.ReactNode;
    ariaLabel: string;
    disabled?: boolean;
    title?: string;
  }> = [
    {
      value: 'mercator',
      label: (
        <span className="inline-flex items-center gap-1.5">
          <MapIcon className="w-3.5 h-3.5" />
          2D
        </span>
      ),
      ariaLabel: '2D Mercator map',
      title: webglFallback ? '2D SVG fallback active (WebGL2 unavailable)' : '2D Mercator map',
    },
    {
      value: 'globe',
      label: (
        <span className="inline-flex items-center gap-1.5">
          <Globe className="w-3.5 h-3.5" />
          3D
        </span>
      ),
      ariaLabel: webglFallback ? '3D Globe unavailable without WebGL2' : '3D Globe view',
      disabled: webglFallback,
      title: webglFallback ? '3D Globe requires WebGL2' : '3D Globe view',
    },
  ];

  if (!isHydrated || !isAuthenticated) {
    return (
      <main className="min-h-screen sm:pl-[58px] pb-[56px] sm:pb-0 flex items-center justify-center">
        <LoadingGlobe caption="Initializing Control Tower…" size={140} />
      </main>
    );
  }

  return (
    <div className="min-h-screen sm:pl-[58px] pb-[64px] sm:pb-0 flex flex-col">
      {/* Refined Single-Row Command Header (no duplicate theme toggle — lives once in left nav rail) */}
      <header
        className="sticky top-0 z-[1040] h-12 px-3 sm:px-4 border-b flex items-center justify-between gap-2 backdrop-blur-md shrink-0"
        style={{
          backgroundColor: 'var(--surface-glass)',
          borderColor: 'var(--border)',
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <h1
            className="font-display text-[15px] font-semibold tracking-[-0.025em] whitespace-nowrap m-0"
            style={{ color: 'var(--ink-loud)' }}
          >
            Control Tower
          </h1>
          <span
            className="hidden sm:inline-flex items-center gap-1.5 font-ui text-[11px] font-medium px-2.5 py-0.5 rounded-full border whitespace-nowrap"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
              color: 'var(--status-jade)',
            }}
          >
            <span className="relative flex h-1.5 w-1.5">
              <span
                className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-60"
                style={{ backgroundColor: 'var(--status-jade)' }}
              />
              <span
                className="relative inline-flex rounded-full h-1.5 w-1.5"
                style={{ backgroundColor: 'var(--status-jade)' }}
              />
            </span>
            <span className="tabular-nums">{entityCount} live</span>
          </span>
        </div>

        {/* Center telemetry strip */}
        <div
          className="hidden xl:flex items-center gap-3 px-2.5 py-1 rounded-full border"
          style={{
            backgroundColor: 'var(--surface-solid)',
            borderColor: 'var(--border)',
          }}
        >
          <ZuluClock />
          <span className="w-px h-3.5" style={{ backgroundColor: 'var(--border)' }} />
          <FeedHealthIndicator />
        </div>

        {/* Right controls — crisp uniform height, clean icons, zero duplicate theme toggle */}
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <SlidingTabPill
            options={projectionOptions}
            value={webglFallback ? 'mercator' : projection}
            onChange={(next) => {
              if (!webglFallback) setProjection(next);
            }}
            layoutId="tower-projection-pill"
          />

          <motion.button
            type="button"
            whileTap={reduced ? undefined : { scale: 0.96 }}
            onClick={() => setShowLayers((v) => !v)}
            aria-pressed={showLayers}
            title="Toggle Layers [L]"
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[7px] border font-ui text-[12px] font-medium cursor-pointer transition-colors hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            style={{
              borderColor: showLayers ? 'var(--accent-primary)' : 'var(--border)',
              color: showLayers ? 'var(--accent-primary)' : 'var(--ink-loud)',
              backgroundColor: showLayers
                ? 'color-mix(in srgb, var(--accent-primary) 9%, var(--surface-solid))'
                : 'var(--surface-solid)',
            }}
          >
            <Layers className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Layers</span>
          </motion.button>

          <motion.button
            type="button"
            whileTap={reduced ? undefined : { scale: 0.96 }}
            onClick={() => setShowAlertsDrawer((v) => !v)}
            aria-expanded={showAlertsDrawer}
            aria-pressed={showAlertsDrawer}
            title="Open Disruptions & Recovery Drawer"
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[7px] border font-ui text-[12px] font-medium cursor-pointer transition-colors hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            style={{
              borderColor: openCount > 0 ? 'color-mix(in srgb, var(--status-crimson) 48%, transparent)' : 'var(--border)',
              color: 'var(--ink-loud)',
              backgroundColor: 'var(--surface-solid)',
            }}
          >
            <Bell
              className="w-3.5 h-3.5"
              style={{ color: openCount > 0 ? 'var(--status-crimson)' : 'var(--ink-muted)' }}
            />
            <span className="hidden sm:inline">Alerts</span>
            {openCount > 0 && (
              <span
                className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full font-display text-[10px] font-semibold tabular-nums text-white"
                style={{ backgroundColor: 'var(--status-crimson)' }}
              >
                {openCountBadge}
              </span>
            )}
          </motion.button>

          <motion.button
            type="button"
            whileTap={reduced ? undefined : { scale: 0.96 }}
            onClick={() => setShowSearch(true)}
            title="Search shipments & ports [S / ⌘K]"
            aria-label="Open search"
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[7px] border font-ui text-[12px] cursor-pointer transition-colors hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            style={{
              borderColor: 'var(--border)',
              color: 'var(--ink-muted)',
              backgroundColor: 'var(--surface-solid)',
            }}
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Search</span>
            <kbd
              className="hidden lg:inline-flex items-center px-1 py-0.5 rounded-[4px] border font-mono text-[9.5px] leading-none"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}
            >
              ⌘K
            </kbd>
          </motion.button>
        </div>
      </header>

      {/* Main Split-Horizon Workspace — Tuned for Lenovo LOQ (1536×864 / 1440×900 / 1280×720) */}
      <main className="flex-1 p-3 sm:p-3.5 grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch min-h-0 lg:min-h-[calc(100vh-48px)]">
        {/* Left: Hero Interactive Freight Tracking Globe / Map */}
        <section className="lg:col-span-7 xl:col-span-8 relative flex flex-col min-h-[420px] lg:min-h-[calc(100vh-76px)]">
          <div className="relative flex-1 min-h-[400px]">
            <ErrorBoundary name="GlobeMap">
              <GlobeMap
                activeLayers={activeLayers}
                projection={projection}
                theme={theme}
                selectedShipmentId={selectedShipmentId}
                modeFilter={modeFilter}
                flyToLocation={flyToLocation}
                focusTarget={focusTarget}
                refreshKey={opsVersion}
                onModeFilterChange={setModeFilter}
                onEntityClick={handleEntityClick}
                onEntityCountChange={setEntityCount}
                onLayerCountsChange={setLayerCounts}
                onMouseCoords={setCoords}
                onViewStateChange={setMapView}
                onWebglFallbackChange={setWebglFallback}
              />
            </ErrorBoundary>

            <AnimatePresence>
              {showLayers && (
                <div className="absolute top-3 left-3 z-30">
                  <LayerPanel
                    counts={layerCounts}
                    activeLayers={activeLayers}
                    setActiveLayers={setActiveLayers}
                    onClose={() => setShowLayers(false)}
                  />
                </div>
              )}
            </AnimatePresence>

            {/* Bottom-Left Coords & ScaleBar */}
            <div
              className="absolute bottom-3 left-3 z-20 hidden sm:flex items-center gap-2.5 px-2.5 py-1.5 rounded-[6px] border pointer-events-none"
              style={{
                backgroundColor: 'var(--surface-glass)',
                borderColor: 'var(--border)',
                backdropFilter: 'blur(8px)',
              }}
            >
              <span className="font-mono text-[10px] tabular-nums" style={{ color: 'var(--ink-body)' }}>
                {coords.lat.toFixed(2)}°{coords.lat >= 0 ? 'N' : 'S'}, {Math.abs(coords.lng).toFixed(2)}°{coords.lng >= 0 ? 'E' : 'W'}
              </span>
              <ScaleBar zoom={mapView.zoom} latitude={mapView.latitude} />
            </div>

            {/* Bottom-Center Clean Mode Filter Pill (Play/Replay bar completely removed!) */}
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%-24px)]">
              <div
                className="p-0.5 rounded-[9px] border backdrop-blur-md"
                style={{
                  backgroundColor: 'var(--surface-glass)',
                  borderColor: 'var(--border)',
                  boxShadow: 'var(--shadow-editorial)',
                }}
              >
                <SlidingTabPill
                  options={modeFilterOptions}
                  value={modeFilter}
                  onChange={setModeFilter}
                  layoutId="tower-mode-filter"
                  size="sm"
                  className="border-0 bg-transparent"
                />
              </div>
            </div>

            {/* Bottom-Right Reset Camera */}
            <motion.button
              type="button"
              whileTap={reduced ? undefined : { scale: 0.95 }}
              onClick={() => setFlyToLocation({ lat: 20, lng: 54, zoom: 1.85, ts: Date.now() })}
              title="Reset view [R]"
              className="absolute bottom-3 right-3 z-20 inline-flex items-center gap-1 h-7 px-2.5 rounded-[6px] border font-ui text-[11px] font-medium cursor-pointer transition-colors hover:bg-[var(--surface-solid)]"
              style={{
                backgroundColor: 'var(--surface-glass)',
                borderColor: 'var(--border)',
                color: 'var(--ink-loud)',
                backdropFilter: 'blur(8px)',
              }}
            >
              <RotateCcw className="w-3 h-3" />
              <span className="hidden sm:inline">Reset</span>
            </motion.button>
          </div>
        </section>

        {/* Right: Tight Operations Column (KPIs + Pending Decision, bottom clearance for Ask Copilot pill) */}
        <section className="lg:col-span-5 xl:col-span-4 flex flex-col gap-3 [@media(max-height:780px)]:gap-2 min-w-0 pb-20 lg:pb-14">
          <div className="flex items-baseline justify-between gap-2 pt-0.5 px-0.5">
            <h2
              className="font-display text-[24px] xl:text-[26px] font-semibold leading-none tracking-[-0.03em] m-0"
              style={{ color: 'var(--ink-loud)' }}
            >
              Operations,{' '}
              <span className="font-serif-editorial font-normal" style={{ color: 'var(--accent-primary)' }}>
                live
              </span>
            </h2>
            <button
              type="button"
              onClick={() => router.push('/insights')}
              className="inline-flex items-center gap-1 font-ui text-[12px] font-medium cursor-pointer hover:underline whitespace-nowrap"
              style={{ color: 'var(--ink-muted)' }}
            >
              Insights
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <ErrorBoundary name="KpiBand">
            <KpiBand window="month" pollMs={90_000} refreshKey={opsVersion} />
          </ErrorBoundary>

          {/* Compact Pending Decision Card */}
          <div
            className="rounded-[8px] border p-4 [@media(max-height:780px)]:p-3 flex flex-col gap-3 [@media(max-height:780px)]:gap-2"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
              boxShadow: 'var(--shadow-editorial)',
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3
                    className="font-display text-[15px] font-semibold tracking-[-0.02em] m-0"
                    style={{ color: 'var(--ink-loud)' }}
                  >
                    Pending decision
                  </h3>
                  {topAlert && (
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-ui text-[10.5px] font-medium flex-shrink-0"
                      style={{
                        backgroundColor: 'color-mix(in srgb, var(--status-crimson) 12%, transparent)',
                        color: 'var(--status-crimson)',
                      }}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: 'var(--status-crimson)' }}
                      />
                      {topAlert.severity.charAt(0) + topAlert.severity.slice(1).toLowerCase()}
                    </span>
                  )}
                </div>
                <p className="font-ui text-[12px] mt-1 mb-0 truncate" style={{ color: 'var(--ink-muted)' }}>
                  {topAlert ? (
                    <>
                      <span>
                        {(topAlert.disruption_type || 'Active disruption')
                          .replaceAll('_', ' ')
                          .toLowerCase()
                          .replace(/^\w/, (c) => c.toUpperCase())}
                      </span>
                      <span className="mx-1.5" style={{ color: 'var(--border-strong)' }}>·</span>
                      <span className="font-mono text-[11px]">{topAlert.shipment_id.slice(0, 12)}</span>
                    </>
                  ) : (
                    'All active corridors operating within SLA thresholds.'
                  )}
                </p>
              </div>
              {topAlert && (
                <div className="flex items-center gap-2 shrink-0 mt-0.5">
                  <button
                    type="button"
                    onClick={() => handleFlyToShipment(topAlert.shipment_id)}
                    title="Locate shipment on map"
                    className="inline-flex items-center gap-1 font-ui text-[12px] font-medium cursor-pointer hover:underline whitespace-nowrap"
                    style={{ color: 'var(--ink-body)' }}
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    Locate
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveAlertIdForOptions(topAlert.id)}
                    className="inline-flex items-center gap-1 font-ui text-[12px] font-medium cursor-pointer hover:underline whitespace-nowrap"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    Compare
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {topAlert && inlineOptions.length > 0 ? (
              <>
                <div className="flex flex-col gap-2 [@media(max-height:780px)]:gap-1.5">
                  {inlineOptions.slice(0, 3).map((opt) => {
                    const active = selectedOptionKey === opt.option_key;
                    const co2Label =
                      opt.co2_delta_kg === 0
                        ? 'No CO₂ change'
                        : `${opt.co2_delta_kg > 0 ? '+' : ''}${Math.round(opt.co2_delta_kg).toLocaleString()} kg CO₂`;
                    return (
                      <motion.button
                        key={opt.option_key}
                        type="button"
                        whileTap={reduced ? undefined : { scale: 0.99 }}
                        onClick={() => setSelectedOptionKey(opt.option_key)}
                        className="w-full text-left py-2.5 [@media(max-height:780px)]:py-1.5 px-3 rounded-[8px] border flex items-center justify-between gap-2.5 transition-colors cursor-pointer hover:border-[var(--border-strong)]"
                        style={{
                          backgroundColor: active
                            ? 'color-mix(in srgb, var(--accent-primary) 7%, var(--surface-solid))'
                            : 'var(--surface-raised)',
                          borderColor: active ? 'var(--accent-primary)' : 'var(--border)',
                        }}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span
                            className="mt-1 w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 transition-colors"
                            style={{
                              borderColor: active ? 'var(--accent-primary)' : 'var(--border-strong)',
                              backgroundColor: 'var(--surface-solid)',
                            }}
                            aria-hidden="true"
                          >
                            {active && (
                              <motion.span
                                layoutId="pending-opt-dot"
                                transition={reduced ? { duration: 0 } : SPRING_SNAPPY}
                                className="w-1.5 h-1.5 rounded-full"
                                style={{ backgroundColor: 'var(--accent-primary)' }}
                              />
                            )}
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className="font-ui text-[12.5px] font-medium leading-snug"
                                style={{ color: 'var(--ink-loud)' }}
                              >
                                {opt.display_name}
                              </span>
                              {opt.recommended && (
                                <span
                                  className="inline-flex items-center px-1.5 py-0.5 rounded-full font-ui text-[10px] font-medium"
                                  style={{
                                    backgroundColor: 'color-mix(in srgb, var(--status-jade) 12%, transparent)',
                                    color: 'var(--status-jade)',
                                  }}
                                >
                                  Best
                                </span>
                              )}
                            </div>
                            <span
                              className="block font-ui text-[11px] mt-0.5"
                              style={{
                                color:
                                  opt.co2_delta_kg <= 0
                                    ? 'var(--status-jade)'
                                    : 'var(--ink-muted)',
                              }}
                            >
                              {co2Label}
                            </span>
                          </div>
                        </div>

                        <span
                          className="font-display text-[14.5px] font-semibold tabular-nums whitespace-nowrap shrink-0"
                          style={{ color: 'var(--ink-loud)' }}
                        >
                          {formatInrCompact(usdToInr(Math.abs(opt.total_impact_usd)))}
                        </span>
                      </motion.button>
                    );
                  })}
                </div>

                {inlineNotice && (
                  <div className="font-ui text-[12px] font-medium" style={{ color: 'var(--status-jade)' }}>
                    {inlineNotice}
                  </div>
                )}

                <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                  <motion.button
                    type="button"
                    whileTap={reduced ? undefined : { scale: 0.98 }}
                    disabled={isViewer || inlineExecuting || !selectedOptionKey}
                    onClick={() => void handleInlineApprove()}
                    className="flex-1 min-w-[140px] h-9 px-4 rounded-[7px] font-ui text-[12.5px] font-medium transition-opacity cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed hover:opacity-90"
                    style={{
                      backgroundColor: 'var(--ink-loud)',
                      color: 'var(--surface-solid)',
                    }}
                  >
                    {inlineExecuting ? 'Executing…' : 'Approve reroute'}
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={reduced ? undefined : { scale: 0.98 }}
                    onClick={() => setActiveAlertIdForOptions(topAlert.id)}
                    className="h-9 px-3.5 rounded-[7px] border font-ui text-[12px] font-medium cursor-pointer transition-colors hover:bg-[var(--bg-subtle)] whitespace-nowrap"
                    style={{ borderColor: 'var(--border)', color: 'var(--ink-body)' }}
                  >
                    3-way compare
                  </motion.button>
                </div>

                {isViewer && (
                  <div className="flex items-center gap-1.5 font-ui text-[11.5px]" style={{ color: 'var(--accent-ochre)' }}>
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    Operator or Admin role required to execute reroutes.
                  </div>
                )}
              </>
            ) : topAlert ? (
              <div
                className="flex-1 flex flex-col items-center justify-center rounded-[6px] border border-dashed p-4 text-center gap-2"
                style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <div className="font-ui text-[12px]" style={{ color: 'var(--ink-body)' }}>
                  Options are computed on demand so the Control Tower loads fast.
                </div>
                {inlineNotice && (
                  <div className="font-ui text-[11.5px]" style={{ color: 'var(--status-crimson)' }}>
                    {inlineNotice}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                  <button
                    type="button"
                    disabled={inlineOptionsLoading}
                    onClick={() => void loadTopAlertOptions()}
                    className="px-3.5 py-1.5 rounded-[6px] font-ui text-[12px] font-medium cursor-pointer disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--ink-loud)',
                      color: 'var(--surface-solid)',
                    }}
                  >
                    {inlineOptionsLoading ? 'Computing options…' : 'Load options'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveAlertIdForOptions(topAlert.id)}
                    className="px-3 py-1.5 rounded-[6px] border font-ui text-[12px] font-medium cursor-pointer hover:bg-[var(--surface-solid)]"
                    style={{ borderColor: 'var(--border)', color: 'var(--ink-loud)' }}
                  >
                    3-way compare
                  </button>
                </div>
              </div>
            ) : !alertsLoaded ? (
              <div
                className="flex-1 flex flex-col items-center justify-center rounded-[6px] border border-dashed p-4 text-center"
                style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <div className="font-ui text-[12px] animate-pulse" style={{ color: 'var(--ink-muted)' }}>
                  Checking active alerts…
                </div>
              </div>
            ) : (
              <div
                className="flex-1 flex flex-col items-center justify-center rounded-[6px] border border-dashed p-4 text-center"
                style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <div className="font-display text-[14px] font-semibold" style={{ color: 'var(--status-jade)' }}>
                  Fleet nominal
                </div>
                <div className="font-ui text-[12px] mt-1" style={{ color: 'var(--ink-muted)' }}>
                  No pending reroute decisions right now. Click any corridor or vessel on the map to inspect.
                </div>
                <button
                  type="button"
                  onClick={() => router.push('/alerts')}
                  className="mt-3 px-3 py-1.5 rounded-[6px] border font-ui text-[12px] font-medium cursor-pointer hover:bg-[var(--surface-solid)]"
                  style={{ borderColor: 'var(--border)', color: 'var(--ink-loud)' }}
                >
                  Open disruption queue →
                </button>
              </div>
            )}
          </div>
        </section>
      </main>

      <SearchBar
        open={showSearch}
        onOpenChange={setShowSearch}
        onLocate={(lat, lng, zoom) => setFlyToLocation({ lat, lng, zoom, ts: Date.now() })}
        onSelectShipment={(sid) => setSelectedShipmentId(sid)}
      />

      {/* Alerts Queue Drawer (single clean sheet — AlertCenter renders embedded without nested sheet) */}
      <AnimatedSheet
        open={showAlertsDrawer}
        onClose={() => setShowAlertsDrawer(false)}
        widthClassName="w-[420px] max-w-[95vw]"
        ariaLabel="Disruptions and Recovery Drawer"
      >
        <AlertCenter
          embedded
          refreshKey={opsVersion}
          onClose={() => setShowAlertsDrawer(false)}
          onOpenCountChange={setOpenAlertTotal}
          onFlyTo={handleFlyToShipment}
          onOpenInspector={(sid) => {
            setShowAlertsDrawer(false);
            setSelectedShipmentId(sid);
          }}
          onOpenOptions={(aid) => {
            setShowAlertsDrawer(false);
            setActiveAlertIdForOptions(aid);
          }}
        />
      </AnimatedSheet>

      {/* Spacious Centered 3-Way Reroute Comparison Modal (never cramped in 440px drawer!) */}
      <AnimatedDialog
        open={Boolean(activeAlertIdForOptions)}
        onClose={() => setActiveAlertIdForOptions(null)}
        maxWidthClassName="max-w-4xl xl:max-w-[980px]"
        ariaLabel="3-Way Reroute Options"
        zIndexClassName="z-[1100]"
      >
        <div className="p-4 sm:p-6 max-h-[88vh] overflow-y-auto">
          <RerouteOptions
            alertId={activeAlertIdForOptions}
            onApproved={() => {
              setOpsVersion((v) => v + 1);
              setActiveAlertIdForOptions(null);
            }}
            onClose={() => setActiveAlertIdForOptions(null)}
          />
        </div>
      </AnimatedDialog>

      <ShipmentInspectorPanel
        shipmentId={selectedShipmentId}
        onClose={() => setSelectedShipmentId(null)}
        refreshKey={opsVersion}
        viewerRole={user?.role}
      />
    </div>
  );
}

export default function HomePage() {
  return (
    <ErrorBoundary name="Control Tower">
      <ControlTower />
    </ErrorBoundary>
  );
}
