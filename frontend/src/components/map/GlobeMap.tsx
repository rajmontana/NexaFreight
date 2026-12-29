'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Deck, GlobeView, MapView, type PickingInfo } from '@deck.gl/core';
import {
  ArcLayer,
  GeoJsonLayer,
  PathLayer,
  PolygonLayer,
  ScatterplotLayer,
  SolidPolygonLayer,
} from '@deck.gl/layers';
import { Plus, Minus, X } from 'lucide-react';

import {
  getAlerts,
  getAllRoutes,
  getDisruptions,
  getPorts,
  getPositionsSnapshot,
  getWarehouses,
  hasToken,
} from '@/lib/nexafreight/client';
import type {
  Alert,
  Disruption,
  PortFeatureCollection,
  PositionOut,
  PositionReport,
  RouteFeatureCollection,
  WarehouseFeatureCollection,
} from '@/lib/nexafreight/types';
import { useSSEPositions } from '@/hooks/useSSEPositions';
import { useReducedMotionPref } from '@/hooks/useReducedMotionPref';
import type { LayerToggleKey, MapProjection, ThemeMode, TransportModeFilter } from '@/types/panels';
import {
  drawFreightIconOnCanvas,
  FREIGHT_ICON_GEOMETRY,
} from './freightIcons';
import {
  getGlobeLightingConfig,
  getPortColorRgba,
  getTrajectoryHex,
  getTrajectoryRgba,
  hexToRgba,
  type RgbaColor,
} from './globeLighting';
import {
  buildGraticuleGeoJson,
  computeSolarTerminator,
  interpolateAlongPolyline,
  normalizeMode,
  type TransportModeKey,
} from './globeMath';
import {
  extractCoastlineSegments,
  normalizeWorldLandForFill,
  type LngLat,
} from './worldLand';

export interface GlobeMapEntityClick {
  type?: string;
  id?: string;
  shipmentId?: string;
  label?: string;
  mode?: TransportModeKey;
  speedKnots?: number | null;
  headingDeg?: number | null;
}

export interface GlobeMapProps {
  activeLayers: Record<string, boolean>;
  projection: MapProjection;
  theme: ThemeMode;
  selectedShipmentId?: string | null;
  modeFilter?: TransportModeFilter;
  flyToLocation?: { lat: number; lng: number; zoom?: number; ts: number } | null;
  refreshKey?: number;
  onEntityClick?: (entity: GlobeMapEntityClick | null) => void;
  onEntityCountChange?: (count: number) => void;
  onLayerCountsChange?: (counts: Partial<Record<LayerToggleKey, number>>) => void;
  onMouseCoords?: (coords: { lat: number; lng: number }) => void;
  onViewStateChange?: (vs: { zoom: number; latitude: number }) => void;
}

interface ParsedRoute {
  id: string;
  shipmentId: string;
  legId?: string;
  vesselMmsi?: string;
  mode: TransportModeKey;
  coords: [number, number][];
  origin: string;
  dest: string;
  disrupted: boolean;
  label: string;
}

interface AirArcDatum {
  id: string;
  shipmentId: string;
  mode: 'AIR';
  sourcePosition: [number, number];
  targetPosition: [number, number];
  height: number;
  tilt: number;
  disrupted: boolean;
  label: string;
}

interface LiveAssetDatum {
  id: string;
  shipmentId: string;
  linked: boolean;
  mode: TransportModeKey;
  lng: number;
  lat: number;
  heading: number;
  label: string;
  lane: string;
  speedKnots?: number | null;
  provenance?: string;
  disrupted: boolean;
}

interface DisruptionNode {
  id: string;
  lng: number;
  lat: number;
  severity: string;
  label: string;
  shipmentId?: string;
}

interface PortDatum {
  id: string;
  locode: string;
  name: string;
  lng: number;
  lat: number;
  congestion: number;
  isActive: boolean;
  kind: 'port' | 'warehouse';
}

function greatCircleAngleDeg(a: [number, number], b: [number, number]): number {
  const toRad = Math.PI / 180;
  const lat1 = a[1] * toRad;
  const lat2 = b[1] * toRad;
  const dLon = (b[0] - a[0]) * toRad;
  const cosAngle =
    Math.sin(lat1) * Math.sin(lat2) + Math.cos(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return Math.acos(Math.max(-1, Math.min(1, cosAngle))) / toRad;
}

function computeAirArcHeight(a: [number, number], b: [number, number]): number {
  const angleDeg = greatCircleAngleDeg(a, b);
  return Math.min(0.55, Math.max(0.14, angleDeg / 145));
}

function calculateBearingDeg(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const toRad = Math.PI / 180;
  const dLng = (lng2 - lng1) * toRad;
  const rLat1 = lat1 * toRad;
  const rLat2 = lat2 * toRad;
  const y = Math.sin(dLng) * Math.cos(rLat2);
  const x = Math.cos(rLat1) * Math.sin(rLat2) - Math.sin(rLat1) * Math.cos(rLat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function projectPointOntoRoute(
  coords: [number, number][],
  lng: number,
  lat: number
): { lng: number; lat: number; heading: number; distSq: number } | null {
  if (!coords || coords.length < 2) return null;
  let bestDistSq = Infinity;
  let bestLng = lng;
  let bestLat = lat;
  let bestHeading = 0;

  for (let i = 0; i < coords.length - 1; i++) {
    const [x1, y1] = coords[i];
    const [x2, y2] = coords[i + 1];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    let t = lenSq > 0 ? ((lng - x1) * dx + (lat - y1) * dy) / lenSq : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = x1 + t * dx;
    const qy = y1 + t * dy;
    const dSq = (lng - qx) ** 2 + (lat - qy) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestLng = qx;
      bestLat = qy;
      bestHeading = calculateBearingDeg(x1, y1, x2, y2);
    }
  }
  return { lng: bestLng, lat: bestLat, heading: bestHeading, distSq: bestDistSq };
}

function shortRef(id: string): string {
  const clean = String(id || '').replace(/^nf-/i, '').toUpperCase();
  if (!clean) return 'SHIPMENT';
  return clean.length > 10 ? `NF-${clean.slice(0, 8)}` : `NF-${clean}`;
}

function simplifyPolyline(coords: [number, number][], maxPoints = 320): [number, number][] {
  if (coords.length <= maxPoints) return coords;
  const out: [number, number][] = [coords[0]];
  const step = (coords.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i++) {
    out.push(coords[Math.round(i * step)]);
  }
  out.push(coords[coords.length - 1]);
  return out;
}

function findNearestLocode(
  coord: [number, number],
  nodes: Array<{ locode: string; lng: number; lat: number }>,
  maxDistDeg = 0.75
): string {
  let best = '';
  let bestSq = maxDistDeg * maxDistDeg;
  for (const n of nodes) {
    const dx = n.lng - coord[0];
    const dy = n.lat - coord[1];
    const dSq = dx * dx + dy * dy;
    if (dSq < bestSq) {
      bestSq = dSq;
      best = n.locode;
    }
  }
  return best;
}

// Tiled 15°×15° spherical quads with 0.06° seam overlap and edge midpoints so
// deck.gl GlobeView renders a completely seamless, smoothly lit sphere.
const OCEAN_SPHERE_QUADS: Array<{ polygon: [number, number][] }> = (() => {
  const quads: Array<{ polygon: [number, number][] }> = [];
  const step = 15;
  const ov = 0.06;
  for (let lon = -180; lon < 180; lon += step) {
    for (let lat = -90; lat < 90; lat += step) {
      const lat0 = Math.max(-89.8, lat - ov);
      const lat1 = Math.min(89.8, lat + step + ov);
      const lon0 = Math.max(-180, lon - ov);
      const lon1 = Math.min(180, lon + step + ov);
      quads.push({
        polygon: [
          [lon0, lat0],
          [(lon0 + lon1) / 2, lat0],
          [lon1, lat0],
          [lon1, (lat0 + lat1) / 2],
          [lon1, lat1],
          [(lon0 + lon1) / 2, lat1],
          [lon0, lat1],
          [lon0, (lat0 + lat1) / 2],
          [lon0, lat0],
        ],
      });
    }
  }
  return quads;
})();

function buildVehiclePolygon(
  lng: number,
  lat: number,
  headingDeg: number,
  mode: TransportModeKey,
  scaleDeg: number
): [number, number][] {
  // Refined directional top-down silhouettes pointing North (+y)
  let shape: [number, number][];
  switch (mode) {
    case 'AIR':
      shape = [
        [0, 1.38], [0.19, 0.34], [1.32, -0.22], [1.26, -0.46],
        [0.2, -0.1], [0.17, -0.84], [0.62, -1.16], [0.56, -1.32],
        [0, -1.06], [-0.56, -1.32], [-0.62, -1.16], [-0.17, -0.84],
        [-0.2, -0.1], [-1.26, -0.46], [-1.32, -0.22], [-0.19, 0.34],
      ];
      break;
    case 'ROAD':
      shape = [
        [-0.36, 1.08], [0.36, 1.08], [0.42, 0.56], [0.48, 0.48],
        [0.48, -1.06], [-0.48, -1.06], [-0.48, 0.48], [-0.42, 0.56],
      ];
      break;
    case 'RAIL':
      shape = [
        [-0.28, 1.3], [0.28, 1.3], [0.34, 0.92], [0.34, -1.28],
        [-0.34, -1.28], [-0.34, 0.92],
      ];
      break;
    default:
      shape = [
        [0, 1.48], [0.48, 0.58], [0.48, -1.12], [0.32, -1.36],
        [-0.32, -1.36], [-0.48, -1.12], [-0.48, 0.58],
      ];
      break;
  }
  const rad = (headingDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cosLat = Math.max(0.28, Math.cos((lat * Math.PI) / 180));
  return shape.map(([sx, sy]) => {
    const rx = sx * cos + sy * sin;
    const ry = -sx * sin + sy * cos;
    return [lng + (rx * scaleDeg) / cosLat, lat + ry * scaleDeg];
  });
}

const DEFAULT_VIEW = {
  longitude: 54,
  latitude: 20,
  zoom: 2.05,
};

const emptySubscribe = () => () => {};
let cachedWebGL2: boolean | null = null;

function canUseWebGL2(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { antialias: true }) || canvas.getContext('webgl2');
    return Boolean(gl);
  } catch {
    return false;
  }
}

function getWebGL2Support(): boolean {
  if (typeof window === 'undefined') return false;
  if (cachedWebGL2 === null) {
    cachedWebGL2 = canUseWebGL2();
  }
  return cachedWebGL2;
}

function extractRouteCoords(geom: GeoJSON.Geometry | null | undefined): [number, number][] {
  if (!geom) return [];
  if (geom.type === 'LineString') {
    return (geom.coordinates as [number, number][]).filter(
      (c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1])
    );
  }
  if (geom.type === 'MultiLineString') {
    const merged: [number, number][] = [];
    for (const seg of geom.coordinates) {
      for (const c of seg) {
        if (Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1])) {
          merged.push([c[0], c[1]]);
        }
      }
    }
    return merged;
  }
  return [];
}

function parseRoutes(
  fc: RouteFeatureCollection | null,
  disruptedShipmentIds: Set<string>,
  lookupNodes: Array<{ locode: string; lng: number; lat: number }>
): ParsedRoute[] {
  if (!fc?.features) return [];
  const out: ParsedRoute[] = [];
  for (const f of fc.features) {
    const props = (f.properties ?? {}) as unknown as Record<string, unknown>;
    const rawCoords = extractRouteCoords(f.geometry as GeoJSON.Geometry | undefined);
    if (rawCoords.length < 2) continue;
    const coords = simplifyPolyline(rawCoords, 320);
    const shipmentId = String(props.shipment_id ?? props.id ?? f.id ?? '');
    const legId = props.leg_id != null ? String(props.leg_id) : undefined;
    const vesselMmsi = props.vessel_mmsi != null ? String(props.vessel_mmsi) : undefined;
    let origin = String(props.origin_locode ?? props.origin ?? '').toUpperCase();
    let dest = String(props.destination_locode ?? props.dest_locode ?? props.destination ?? '').toUpperCase();
    if (!origin && lookupNodes.length > 0) {
      origin = findNearestLocode(coords[0], lookupNodes);
    }
    if (!dest && lookupNodes.length > 0) {
      dest = findNearestLocode(coords[coords.length - 1], lookupNodes);
    }
    const mode = normalizeMode(String(props.mode ?? props.transport_mode ?? 'SEA'));
    const status = String(props.status ?? '').toUpperCase();
    const disrupted =
      disruptedShipmentIds.has(shipmentId) ||
      status === 'DELAYED' ||
      status === 'DISRUPTED' ||
      Boolean(props.has_alert);
    out.push({
      id: String(props.leg_id ?? props.id ?? `${shipmentId}-${origin}-${dest}-${out.length}`),
      shipmentId,
      legId,
      vesselMmsi,
      mode,
      coords,
      origin,
      dest,
      disrupted,
      label: origin && dest ? `${origin} → ${dest}` : shortRef(shipmentId),
    });
  }
  return out;
}

export default function GlobeMap({
  activeLayers,
  projection,
  theme,
  selectedShipmentId = null,
  modeFilter = 'ALL',
  flyToLocation = null,
  refreshKey = 0,
  onEntityClick,
  onEntityCountChange,
  onLayerCountsChange,
  onMouseCoords,
  onViewStateChange,
}: GlobeMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const deckCanvasRef = useRef<HTMLCanvasElement>(null);
  const fallbackCanvasRef = useRef<HTMLCanvasElement>(null);

  const deckRef = useRef<Deck<GlobeView | MapView> | null>(null);
  const viewStateRef = useRef<{ longitude: number; latitude: number; zoom: number }>({
    ...DEFAULT_VIEW,
  });
  const viewEmitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverCoordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reducedMotion = useReducedMotionPref();
  const webglOk = useSyncExternalStore(emptySubscribe, getWebGL2Support, () => false);
  const [landGeo, setLandGeo] = useState<GeoJSON.FeatureCollection | null>(null);
  const [routesFc, setRoutesFc] = useState<RouteFeatureCollection | null>(null);
  const [portsFc, setPortsFc] = useState<PortFeatureCollection | null>(null);
  const [warehousesFc, setWarehousesFc] = useState<WarehouseFeatureCollection | null>(null);
  const [disruptions, setDisruptions] = useState<Disruption[]>([]);
  const [openAlerts, setOpenAlerts] = useState<Alert[]>([]);
  const [snapshotPositions, setSnapshotPositions] = useState<PositionOut[]>([]);
  const [ssePositions, setSsePositions] = useState<PositionReport[]>([]);
  const [zoomBucket, setZoomBucket] = useState<number>(2);
  const [hoverTip, setHoverTip] = useState<{
    x: number;
    y: number;
    title: string;
    lane?: string;
    meta?: string;
    accent?: string;
  } | null>(null);
  const [selectedFeature, setSelectedFeature] = useState<{
    title: string;
    subtitle?: string;
    details: Array<{ label: string; value: string }>;
    accent?: string;
    kind: string;
  } | null>(null);

  const sseThrottleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestSseMapRef = useRef<Record<string, PositionReport>>({});

  const handlePositionsUpdate = useCallback((next: Record<string, PositionReport>) => {
    latestSseMapRef.current = next;
    if (sseThrottleTimerRef.current) return;
    sseThrottleTimerRef.current = setTimeout(() => {
      sseThrottleTimerRef.current = null;
      setSsePositions(Object.values(latestSseMapRef.current));
    }, 650);
  }, []);

  useEffect(() => {
    return () => {
      if (sseThrottleTimerRef.current) clearTimeout(sseThrottleTimerRef.current);
      if (viewEmitTimerRef.current) clearTimeout(viewEmitTimerRef.current);
      if (hoverCoordTimerRef.current) clearTimeout(hoverCoordTimerRef.current);
    };
  }, []);

  useSSEPositions({
    enabled: true,
    emitReactState: false,
    onPositionsUpdate: handlePositionsUpdate,
  });

  const graticuleGeo = useMemo(() => buildGraticuleGeoJson(), []);
  const terminatorGeo = useMemo(() => computeSolarTerminator(new Date()), []);
  const cfg = useMemo(() => getGlobeLightingConfig(theme), [theme]);
  const normalizedLandFill = useMemo(
    () => (landGeo ? normalizeWorldLandForFill(landGeo, projection) : null),
    [landGeo, projection]
  );
  const coastlineSegments = useMemo(
    () => (landGeo ? extractCoastlineSegments(landGeo) : []),
    [landGeo]
  );

  useEffect(() => {
    let cancelled = false;
    fetch('/data/world-land-110m.geojson')
      .then((r) => (r.ok ? r.json() : null))
      .then((json: GeoJSON.FeatureCollection | null) => {
        if (!cancelled && json) setLandGeo(json);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Load ONLY real backend map datasets
  useEffect(() => {
    let cancelled = false;

    async function fetchMapData() {
      if (!hasToken()) return;
      const [rRoutes, rPorts, rWh, rDis, rAlerts, rSnap] = await Promise.allSettled([
        getAllRoutes(),
        getPorts(),
        getWarehouses(),
        getDisruptions({ status: 'ACTIVE' }),
        getAlerts({ status: 'OPEN' }),
        getPositionsSnapshot(),
      ]);
      if (cancelled) return;

      if (rRoutes.status === 'fulfilled') setRoutesFc(rRoutes.value);
      if (rPorts.status === 'fulfilled') setPortsFc(rPorts.value);
      if (rWh.status === 'fulfilled') setWarehousesFc(rWh.value);
      if (rDis.status === 'fulfilled') setDisruptions(rDis.value?.disruptions ?? []);
      if (rAlerts.status === 'fulfilled') setOpenAlerts(rAlerts.value?.alerts ?? []);
      if (rSnap.status === 'fulfilled' && Array.isArray(rSnap.value)) {
        setSnapshotPositions(rSnap.value);
      }
    }

    void fetchMapData();
    const onAuth = () => void fetchMapData();
    window.addEventListener('nexafreight:auth_success', onAuth);
    return () => {
      cancelled = true;
      window.removeEventListener('nexafreight:auth_success', onAuth);
    };
  }, [refreshKey]);

  const disruptedShipmentIds = useMemo(() => {
    const s = new Set<string>();
    for (const a of openAlerts) {
      if (a.shipment_id) s.add(a.shipment_id);
    }
    for (const d of disruptions) {
      if (d.shipment_id) s.add(d.shipment_id);
    }
    return s;
  }, [openAlerts, disruptions]);

  const lookupNodes = useMemo(() => {
    const nodes: Array<{ locode: string; lng: number; lat: number }> = [];
    if (portsFc?.features) {
      for (const f of portsFc.features) {
        const coords = f.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;
        const p = f.properties as unknown as Record<string, unknown>;
        const locode = String(p.un_locode ?? p.locode ?? p.code ?? '').toUpperCase();
        if (locode) nodes.push({ locode, lng: coords[0], lat: coords[1] });
      }
    }
    if (warehousesFc?.features) {
      for (const f of warehousesFc.features) {
        const coords = f.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;
        const p = f.properties as unknown as Record<string, unknown>;
        const locode = String(p.locode ?? p.warehouse_id ?? '').toUpperCase();
        if (locode) nodes.push({ locode, lng: coords[0], lat: coords[1] });
      }
    }
    return nodes;
  }, [portsFc, warehousesFc]);

  const allRoutes = useMemo(
    () => parseRoutes(routesFc, disruptedShipmentIds, lookupNodes),
    [routesFc, disruptedShipmentIds, lookupNodes]
  );

  // Build exact backend lookup indices matching legacy GlobeMap (leg_id / vessel_mmsi -> shipmentId & route)
  const routeLookup = useMemo(() => {
    const byLeg = new Map<string, ParsedRoute>();
    const byVessel = new Map<string, ParsedRoute>();
    const byShipment = new Map<string, ParsedRoute>();
    for (const r of allRoutes) {
      if (r.legId) byLeg.set(r.legId, r);
      if (r.vesselMmsi) byVessel.set(r.vesselMmsi, r);
      if (r.shipmentId && !byShipment.has(r.shipmentId)) {
        byShipment.set(r.shipmentId, r);
      }
    }
    return { byLeg, byVessel, byShipment };
  }, [allRoutes]);

  const visibleRoutes = useMemo(() => {
    return allRoutes.filter((r) => {
      if (modeFilter !== 'ALL' && r.mode !== modeFilter) return false;
      if (r.mode === 'AIR' && !activeLayers.flights && modeFilter === 'ALL') return false;
      if (r.mode === 'SEA' && !activeLayers.maritime && !activeLayers.routes) return false;
      if (!activeLayers.routes && r.mode !== 'AIR') return false;
      return true;
    });
  }, [allRoutes, activeLayers.flights, activeLayers.maritime, activeLayers.routes, modeFilter]);

  const surfaceRoutes = useMemo(
    () => visibleRoutes.filter((r) => r.mode !== 'AIR'),
    [visibleRoutes]
  );

  const airRoutes = useMemo(
    () => visibleRoutes.filter((r) => r.mode === 'AIR'),
    [visibleRoutes]
  );

  const airArcs = useMemo<AirArcDatum[]>(() => {
    const pairCounts = new Map<string, number>();
    const out: AirArcDatum[] = [];
    for (const r of airRoutes) {
      if (r.coords.length < 2) continue;
      const src = r.coords[0];
      const dst = r.coords[r.coords.length - 1];
      const key = `${src[0].toFixed(1)},${src[1].toFixed(1)}->${dst[0].toFixed(1)},${dst[1].toFixed(1)}`;
      const seen = pairCounts.get(key) ?? 0;
      pairCounts.set(key, seen + 1);
      const tilt = seen === 0 ? 0 : (seen % 2 === 1 ? 1 : -1) * Math.ceil(seen / 2) * 5;
      out.push({
        id: `arc-${r.id}`,
        shipmentId: r.shipmentId,
        mode: 'AIR',
        sourcePosition: src,
        targetPosition: dst,
        height: computeAirArcHeight(src, dst),
        tilt,
        disrupted: r.disrupted,
        label: r.label,
      });
    }
    return out;
  }, [airRoutes]);

  const activePortsOnly = Boolean(activeLayers.active_ports_only);

  const portData = useMemo<PortDatum[]>(() => {
    const activeLocodes = new Set<string>();
    for (const r of allRoutes) {
      if (r.origin) activeLocodes.add(r.origin);
      if (r.dest) activeLocodes.add(r.dest);
    }
    const items: PortDatum[] = [];
    if (portsFc?.features) {
      for (const f of portsFc.features) {
        const coords = f.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;
        const p = f.properties as unknown as Record<string, unknown>;
        const locode = String(p.un_locode ?? p.locode ?? p.code ?? '').toUpperCase();
        const congestion = Number(p.congestion_index ?? p.congestion ?? 1);
        const isActive = activeLocodes.has(locode) || congestion >= 1.35;
        if (activePortsOnly && !isActive) continue;
        items.push({
          id: locode || String(p.id ?? items.length),
          locode,
          name: String(p.name ?? locode ?? 'Port'),
          lng: coords[0],
          lat: coords[1],
          congestion,
          isActive,
          kind: 'port',
        });
      }
    }
    if (warehousesFc?.features && !activePortsOnly) {
      for (const f of warehousesFc.features) {
        const coords = f.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;
        const p = f.properties;
        items.push({
          id: p.warehouse_id || `wh-${items.length}`,
          locode: p.warehouse_id || 'WH',
          name: p.name || 'Warehouse',
          lng: coords[0],
          lat: coords[1],
          congestion: 0,
          isActive: false,
          kind: 'warehouse',
        });
      }
    }
    return items;
  }, [portsFc, warehousesFc, allRoutes, activePortsOnly]);

  const disruptionNodes = useMemo<DisruptionNode[]>(() => {
    if (!activeLayers.disruptions) return [];
    const nodes: DisruptionNode[] = [];

    for (const a of openAlerts) {
      const rt = routeLookup.byShipment.get(a.shipment_id);
      if (rt && rt.coords.length >= 2) {
        const mid = interpolateAlongPolyline(rt.coords, 0.52);
        if (mid) {
          nodes.push({
            id: a.id,
            lng: mid.lng,
            lat: mid.lat,
            severity: a.severity,
            label: (a.disruption_type || 'Active alert').replaceAll('_', ' '),
            shipmentId: a.shipment_id,
          });
        }
      }
    }

    for (const d of disruptions) {
      const rt = routeLookup.byShipment.get(d.shipment_id);
      if (rt && rt.coords.length >= 2) {
        const mid = interpolateAlongPolyline(rt.coords, 0.48);
        if (mid && !nodes.some((n) => n.shipmentId === d.shipment_id)) {
          nodes.push({
            id: d.id,
            lng: mid.lng,
            lat: mid.lat,
            severity: 'HIGH',
            label: d.description || (d.disruption_type || 'Disruption').replaceAll('_', ' '),
            shipmentId: d.shipment_id,
          });
        }
      }
    }
    return nodes;
  }, [activeLayers.disruptions, openAlerts, disruptions, routeLookup]);

  // Resolve real live SSE / snapshot positions -> true shipmentId & snapped route heading
  const liveAssets = useMemo<LiveAssetDatum[]>(() => {
    const out: LiveAssetDatum[] = [];
    const coveredShipments = new Set<string>();

    const resolveRecord = (pos: PositionReport | PositionOut) => {
      const raw = pos as unknown as Record<string, unknown>;
      const rawLat = Number(raw.lat ?? raw.latitude);
      const rawLng = Number(raw.lon ?? raw.longitude);
      if (!Number.isFinite(rawLat) || !Number.isFinite(rawLng)) return;

      const assetId = String(pos.asset_id ?? '');
      const rawShipmentId = raw.shipment_id ? String(raw.shipment_id) : '';
      const matchedRoute =
        (rawShipmentId && routeLookup.byShipment.get(rawShipmentId)) ||
        routeLookup.byLeg.get(assetId) ||
        routeLookup.byVessel.get(assetId) ||
        undefined;

      const resolvedMode = matchedRoute?.mode ?? normalizeMode(pos.asset_type);
      if (modeFilter !== 'ALL' && resolvedMode !== modeFilter) return;
      if (resolvedMode === 'AIR' && !activeLayers.flights && modeFilter === 'ALL') return;
      if (resolvedMode === 'SEA' && !activeLayers.maritime) return;

      let lng = rawLng;
      let lat = rawLat;
      let heading = Number(pos.heading_deg ?? 0);

      // Snap onto real route geometry for clean alignment & accurate bearing
      if (matchedRoute && matchedRoute.coords.length >= 2) {
        const snapped = projectPointOntoRoute(matchedRoute.coords, rawLng, rawLat);
        if (snapped && snapped.distSq < 16) {
          lng = snapped.lng;
          lat = snapped.lat;
          if (!Number.isFinite(heading) || heading === 0) {
            heading = snapped.heading;
          }
        }
      }

      const finalShipmentId = rawShipmentId || matchedRoute?.shipmentId || '';
      const linked = Boolean(finalShipmentId);
      if (finalShipmentId) coveredShipments.add(finalShipmentId);

      out.push({
        id: assetId || `pos-${out.length}`,
        shipmentId: finalShipmentId,
        linked,
        mode: resolvedMode,
        lng,
        lat,
        heading: Number.isFinite(heading) ? heading : 0,
        label: finalShipmentId ? shortRef(finalShipmentId) : assetId || 'Live Asset',
        lane: matchedRoute?.label || `${resolvedMode} asset`,
        speedKnots: pos.speed_knots != null && Number.isFinite(Number(pos.speed_knots)) ? Number(pos.speed_knots) : null,
        provenance: String(pos.provenance || 'REAL'),
        disrupted: finalShipmentId ? disruptedShipmentIds.has(finalShipmentId) : false,
      });
    };

    const sourceList = ssePositions.length > 0 ? ssePositions : snapshotPositions;
    for (const pos of sourceList) resolveRecord(pos);

    // Ensure every visible backend corridor without a live packet still shows its clickable freight marker
    for (const r of visibleRoutes) {
      if (r.shipmentId && coveredShipments.has(r.shipmentId)) continue;
      const p = interpolateAlongPolyline(r.coords, 0.56);
      if (!p) continue;
      if (r.shipmentId) coveredShipments.add(r.shipmentId);
      out.push({
        id: `route-asset-${r.id}`,
        shipmentId: r.shipmentId,
        linked: Boolean(r.shipmentId),
        mode: r.mode,
        lng: p.lng,
        lat: p.lat,
        heading: p.heading,
        label: shortRef(r.shipmentId),
        lane: r.label,
        speedKnots: null,
        provenance: 'DERIVED',
        disrupted: r.disrupted,
      });
    }

    return out;
  }, [
    ssePositions,
    snapshotPositions,
    visibleRoutes,
    routeLookup,
    modeFilter,
    activeLayers.flights,
    activeLayers.maritime,
    disruptedShipmentIds,
  ]);

  useEffect(() => {
    onEntityCountChange?.(liveAssets.length);
    onLayerCountsChange?.({
      maritime:
        liveAssets.filter((a) => a.mode === 'SEA').length ||
        allRoutes.filter((r) => r.mode === 'SEA').length,
      routes: allRoutes.length,
      ports: portsFc?.features?.length ?? 0,
      active_ports_only: portData.filter((p) => p.isActive).length,
      disruptions: disruptionNodes.length,
      weather: 0,
      flights: allRoutes.filter((r) => r.mode === 'AIR').length,
    });
  }, [liveAssets, allRoutes, portsFc, portData, disruptionNodes, onEntityCountChange, onLayerCountsChange]);

  // Smooth zoom-proportional silhouette size (crisp and legible at default zoom, never bloated)
  const iconScaleDeg = useMemo(() => {
    return Math.max(0.28, Math.min(2.1, 4.9 / Math.pow(2, Math.max(0.85, zoomBucket))));
  }, [zoomBucket]);

  const deckLayers = useMemo(() => {
    const hasSelection = Boolean(selectedShipmentId);
    const layers = [];

    layers.push(
      new SolidPolygonLayer({
        id: 'ocean-sphere',
        data: OCEAN_SPHERE_QUADS,
        getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
        getFillColor: cfg.oceanRgba,
        extruded: false,
        stroked: false,
        filled: true,
        opacity: 1,
        parameters:
          projection === 'globe'
            ? {
                depthWriteEnabled: true,
                depthCompare: 'less-equal',
              }
            : { depthWriteEnabled: false },
        material: {
          ambient: cfg.material.ambient,
          diffuse: cfg.material.diffuse,
          shininess: cfg.material.shininess,
          specularColor: cfg.material.specularColor,
        },
      })
    );

    if (normalizedLandFill) {
      layers.push(
        new GeoJsonLayer({
          id: 'world-land',
          data: normalizedLandFill,
          filled: true,
          stroked: false,
          getFillColor: cfg.landRgba,
          parameters: {
            cullMode: projection === 'globe' ? 'back' : 'none',
            depthWriteEnabled: false,
            depthCompare: 'always',
          },
          material: {
            ambient: cfg.landMaterial.ambient,
            diffuse: cfg.landMaterial.diffuse,
            shininess: cfg.landMaterial.shininess,
            specularColor: cfg.landMaterial.specularColor,
          },
        })
      );
    }

    if (coastlineSegments.length > 0) {
      layers.push(
        new PathLayer<LngLat[]>({
          id: 'world-coastlines',
          data: coastlineSegments,
          getPath: (d) => d,
          getColor: cfg.coastlineRgba,
          getWidth: theme === 'night' ? 1.05 : 0.95,
          widthUnits: 'pixels',
          pickable: false,
          parameters: {
            depthWriteEnabled: false,
            depthCompare: 'less-equal',
          },
        })
      );
    }

    layers.push(
      new GeoJsonLayer({
        id: 'globe-graticule',
        data: graticuleGeo,
        stroked: true,
        filled: false,
        getLineColor: cfg.graticuleRgba,
        getLineWidth: 0.55,
        lineWidthUnits: 'pixels',
        parameters: {
          cullMode: projection === 'globe' ? 'back' : 'none',
          depthWriteEnabled: false,
          depthCompare: 'less-equal',
        },
      })
    );

    if (activeLayers.day_night) {
      layers.push(
        new GeoJsonLayer({
          id: 'solar-terminator',
          data: terminatorGeo,
          filled: true,
          stroked: false,
          getFillColor: theme === 'night' ? [5, 8, 18, 92] : [28, 27, 24, 22],
          parameters: { depthWriteEnabled: false, depthCompare: 'less-equal' },
        })
      );
    }

    // Crisp cased freight corridors (clickable to open shipment detail)
    const groundRoutes = projection === 'globe' ? surfaceRoutes : visibleRoutes;
    layers.push(
      new PathLayer<ParsedRoute>({
        id: 'corridor-paths-casing',
        data: groundRoutes,
        getPath: (d) => d.coords,
        getColor: (d) => {
          const base = cfg.routeCasingRgba;
          if (hasSelection && d.shipmentId !== selectedShipmentId) {
            return [base[0], base[1], base[2], Math.round(base[3] * 0.25)] as RgbaColor;
          }
          return base;
        },
        getWidth: (d) =>
          (d.shipmentId === selectedShipmentId ? 4.4 : d.disrupted ? 2.8 : 2.1) +
          (theme === 'night' ? 2.4 : 2.2),
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
        pickable: false,
        updateTriggers: {
          getColor: [theme, selectedShipmentId],
          getWidth: [selectedShipmentId, theme],
        },
      }),
      new PathLayer<ParsedRoute>({
        id: 'corridor-paths',
        data: groundRoutes,
        getPath: (d) => d.coords,
        getColor: (d) => {
          const base = getTrajectoryRgba(d.mode, theme, d.disrupted, 240);
          if (hasSelection && d.shipmentId !== selectedShipmentId) {
            return [base[0], base[1], base[2], 56] as RgbaColor;
          }
          return base;
        },
        getWidth: (d) => (d.shipmentId === selectedShipmentId ? 4.0 : d.disrupted ? 2.6 : 1.95),
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
        pickable: true,
        updateTriggers: {
          getColor: [theme, selectedShipmentId],
          getWidth: [selectedShipmentId],
        },
      })
    );

    if (projection === 'globe' && airArcs.length > 0) {
      layers.push(
        new PathLayer<ParsedRoute>({
          id: 'air-ground-tracks',
          data: airRoutes,
          getPath: (d) => d.coords,
          getColor: (d) => {
            const base = getTrajectoryRgba('AIR', theme, d.disrupted, theme === 'night' ? 54 : 40);
            if (hasSelection && d.shipmentId !== selectedShipmentId) {
              return [base[0], base[1], base[2], 14] as RgbaColor;
            }
            return base;
          },
          getWidth: 1.0,
          widthUnits: 'pixels',
          pickable: false,
          updateTriggers: { getColor: [theme, selectedShipmentId] },
        }),
        new ArcLayer<AirArcDatum>({
          id: 'air-arcs',
          data: airArcs,
          greatCircle: true,
          numSegments: 48,
          getSourcePosition: (d) => d.sourcePosition,
          getTargetPosition: (d) => d.targetPosition,
          getHeight: (d) => d.height,
          getTilt: (d) => d.tilt,
          getSourceColor: (d) => {
            const base = getTrajectoryRgba('AIR', theme, d.disrupted, 245);
            if (hasSelection && d.shipmentId !== selectedShipmentId) {
              return [base[0], base[1], base[2], 52] as RgbaColor;
            }
            return !d.disrupted && theme === 'night' ? ([122, 246, 250, 245] as RgbaColor) : base;
          },
          getTargetColor: (d) => {
            const base = getTrajectoryRgba('AIR', theme, d.disrupted, 240);
            if (hasSelection && d.shipmentId !== selectedShipmentId) {
              return [base[0], base[1], base[2], 52] as RgbaColor;
            }
            return base;
          },
          getWidth: (d) => (d.shipmentId === selectedShipmentId ? 3.8 : d.disrupted ? 2.6 : 2.0),
          widthUnits: 'pixels',
          pickable: true,
          updateTriggers: {
            getSourceColor: [theme, selectedShipmentId],
            getTargetColor: [theme, selectedShipmentId],
            getWidth: [selectedShipmentId],
          },
        })
      );
    }

    if (activeLayers.ports) {
      layers.push(
        new ScatterplotLayer<PortDatum>({
          id: 'port-nodes',
          data: portData,
          getPosition: (d) => [d.lng, d.lat],
          getRadius: (d) => (d.isActive ? 4.2 : 2.8),
          radiusUnits: 'pixels',
          filled: true,
          stroked: true,
          getFillColor: (d) =>
            d.kind === 'warehouse'
              ? hexToRgba(theme === 'night' ? '#8B7FD4' : '#5F509D', 225)
              : getPortColorRgba(d.congestion, theme),
          getLineColor: theme === 'night' ? [12, 16, 33, 235] : [255, 255, 255, 245],
          getLineWidth: 1.25,
          lineWidthUnits: 'pixels',
          pickable: true,
        })
      );
    }

    if (activeLayers.disruptions && disruptionNodes.length > 0) {
      const disCol = getTrajectoryRgba('SEA', theme, true, 225);
      layers.push(
        new ScatterplotLayer<DisruptionNode>({
          id: 'disruption-rings',
          data: disruptionNodes,
          getPosition: (d) => [d.lng, d.lat],
          getRadius: 7.5,
          radiusUnits: 'pixels',
          filled: true,
          stroked: true,
          getFillColor: [disCol[0], disCol[1], disCol[2], 32],
          getLineColor: disCol,
          getLineWidth: 1.5,
          lineWidthUnits: 'pixels',
          pickable: true,
        })
      );
    }

    // Crisp selection halo ONLY for the actively selected shipment (no overlapping red target rings!)
    const ringAssets = selectedShipmentId
      ? liveAssets.filter((a) => a.shipmentId === selectedShipmentId)
      : [];
    if (ringAssets.length > 0) {
      layers.push(
        new ScatterplotLayer<LiveAssetDatum>({
          id: 'live-assets-rings',
          data: ringAssets,
          getPosition: (d) => [d.lng, d.lat],
          getRadius: 18,
          radiusUnits: 'pixels',
          filled: true,
          stroked: true,
          getFillColor: (d) => getTrajectoryRgba(d.mode, theme, d.disrupted, 54),
          getLineColor: (d) => getTrajectoryRgba(d.mode, theme, d.disrupted, 230),
          getLineWidth: 2,
          lineWidthUnits: 'pixels',
          pickable: false,
          updateTriggers: {
            getFillColor: [theme, selectedShipmentId],
            getLineColor: [theme, selectedShipmentId],
          },
        })
      );
    }

    // Crisp pure-WebGL vector vehicle silhouettes (clickable, directional, zoom-scaled)
    layers.push(
      new PolygonLayer<LiveAssetDatum>({
        id: 'live-assets-vectors',
        data: liveAssets,
        getPolygon: (d) =>
          buildVehiclePolygon(
            d.lng,
            d.lat,
            d.heading,
            d.mode,
            d.shipmentId === selectedShipmentId ? iconScaleDeg * 1.35 : iconScaleDeg
          ),
        filled: true,
        stroked: true,
        getFillColor: (d) => {
          const c = getTrajectoryRgba(d.mode, theme, d.disrupted, 250);
          if (hasSelection && d.shipmentId !== selectedShipmentId) {
            return [c[0], c[1], c[2], 105] as RgbaColor;
          }
          return c;
        },
        getLineColor: theme === 'night' ? [255, 255, 255, 240] : [255, 255, 255, 250],
        getLineWidth: 1.4,
        lineWidthUnits: 'pixels',
        pickable: true,
        updateTriggers: {
          getFillColor: [theme, selectedShipmentId],
          getPolygon: [selectedShipmentId, iconScaleDeg],
        },
      })
    );

    return layers;
  }, [
    theme,
    cfg,
    projection,
    normalizedLandFill,
    coastlineSegments,
    graticuleGeo,
    terminatorGeo,
    activeLayers,
    visibleRoutes,
    surfaceRoutes,
    airRoutes,
    airArcs,
    portData,
    disruptionNodes,
    liveAssets,
    selectedShipmentId,
    iconScaleDeg,
  ]);

  const handlePickingHover = useCallback(
    (info: PickingInfo) => {
      if (info.coordinate && onMouseCoords && !hoverCoordTimerRef.current) {
        const [lng, lat] = info.coordinate;
        hoverCoordTimerRef.current = setTimeout(() => {
          hoverCoordTimerRef.current = null;
          onMouseCoords({ lng, lat });
        }, 100);
      }
      if (!info.object) {
        setHoverTip(null);
        return;
      }
      const obj = info.object as Record<string, unknown>;
      const layerId = String(info.layer?.id ?? '');
      let title = String(obj.label ?? obj.name ?? obj.locode ?? 'Asset');
      let lane: string | undefined;
      let meta: string | undefined;
      let accent: string | undefined;

      if (layerId === 'live-assets-vectors') {
        const mode = String(obj.mode ?? 'SEA');
        const speed = obj.speedKnots != null ? ` · ${Number(obj.speedKnots).toFixed(1)} kts` : '';
        const dis = obj.disrupted ? ' · Alert' : '';
        title = String(obj.label ?? 'Shipment');
        lane = obj.lane ? String(obj.lane) : undefined;
        meta = `${mode}${speed}${dis}${obj.linked ? ' · Click for details' : ''}`;
        accent = getTrajectoryHex(mode, theme, Boolean(obj.disrupted));
      } else if (layerId === 'corridor-paths' || layerId === 'air-arcs') {
        const mode = String(obj.mode ?? 'SEA');
        title = obj.shipmentId ? shortRef(String(obj.shipmentId)) : 'Corridor';
        lane = String(obj.label ?? '');
        meta = `${mode}${obj.disrupted ? ' · Disrupted' : ''} · Click for details`;
        accent = getTrajectoryHex(mode, theme, Boolean(obj.disrupted));
      } else if (layerId === 'port-nodes') {
        title = String(obj.name ?? obj.locode ?? 'Port');
        lane = obj.locode ? String(obj.locode) : undefined;
        meta =
          obj.kind === 'warehouse'
            ? 'Warehouse hub'
            : `Congestion ${Number(obj.congestion ?? 1).toFixed(2)}×`;
      } else if (layerId === 'disruption-rings') {
        title = String(obj.label ?? 'Disruption');
        meta = `${String(obj.severity ?? 'HIGH')} · Click to inspect`;
        accent = theme === 'night' ? '#E54D62' : '#B63245';
      }

      const maxLeft = Math.max(8, (containerRef.current?.clientWidth ?? 420) - 210);
      setHoverTip({
        x: Math.min(Math.max(8, info.x + 14), maxLeft),
        y: Math.max(8, info.y - 46),
        title,
        lane,
        meta,
        accent,
      });
    },
    [onMouseCoords, theme]
  );

  const handlePickingClick = useCallback(
    (info: PickingInfo) => {
      if (!info.object) {
        setSelectedFeature(null);
        return;
      }
      const obj = info.object as Record<string, unknown>;
      const layerId = String(info.layer?.id ?? '');
      const sid = obj.shipmentId ? String(obj.shipmentId) : undefined;

      if (sid) {
        setSelectedFeature(null);
        onEntityClick?.({
          type: layerId,
          id: obj.id ? String(obj.id) : undefined,
          shipmentId: sid,
          label: obj.label ? String(obj.label) : undefined,
          mode: obj.mode ? normalizeMode(String(obj.mode)) : undefined,
          speedKnots:
            obj.speedKnots != null && Number.isFinite(Number(obj.speedKnots))
              ? Number(obj.speedKnots)
              : null,
          headingDeg:
            obj.heading != null && Number.isFinite(Number(obj.heading))
              ? Number(obj.heading)
              : null,
        });
        return;
      }

      if (layerId === 'port-nodes') {
        const isWarehouse = obj.kind === 'warehouse';
        const locode = obj.locode ? String(obj.locode) : '—';
        const congestion = Number(obj.congestion ?? 1);
        const lng = Number(obj.lng);
        const lat = Number(obj.lat);
        setSelectedFeature({
          kind: isWarehouse ? 'Warehouse' : 'Port',
          title: String(obj.name ?? locode),
          subtitle: locode,
          accent: isWarehouse
            ? theme === 'night'
              ? '#8B7FD4'
              : '#5F509D'
            : theme === 'night'
              ? '#4EA8A0'
              : '#254685',
          details: isWarehouse
            ? [
                { label: 'Code', value: locode },
                { label: 'Type', value: 'Distribution hub' },
                {
                  label: 'Coords',
                  value:
                    Number.isFinite(lat) && Number.isFinite(lng)
                      ? `${lat.toFixed(2)}°, ${lng.toFixed(2)}°`
                      : '—',
                },
              ]
            : [
                { label: 'UN/LOCODE', value: locode },
                {
                  label: 'Congestion',
                  value: `${congestion.toFixed(2)}×${congestion >= 1.35 ? ' · Elevated' : ''}`,
                },
                { label: 'Status', value: obj.isActive ? 'Active corridor' : 'Monitored' },
              ],
        });
        return;
      }

      if (layerId === 'live-assets-vectors') {
        const mode = String(obj.mode ?? 'SEA');
        const speed =
          obj.speedKnots != null && Number.isFinite(Number(obj.speedKnots))
            ? `${Number(obj.speedKnots).toFixed(1)} kts`
            : '—';
        setSelectedFeature({
          kind: 'Unlinked asset',
          title: String(obj.label ?? obj.id ?? 'Live asset'),
          subtitle: obj.lane ? String(obj.lane) : `${mode} position feed`,
          accent: getTrajectoryHex(mode, theme, Boolean(obj.disrupted)),
          details: [
            { label: 'Mode', value: mode },
            { label: 'Speed', value: speed },
            { label: 'Link', value: 'No waybill matched' },
          ],
        });
        return;
      }

      if (layerId === 'disruption-rings') {
        setSelectedFeature({
          kind: 'Disruption',
          title: String(obj.label ?? 'Active disruption'),
          subtitle: String(obj.severity ?? 'HIGH'),
          accent: theme === 'night' ? '#E54D62' : '#B63245',
          details: [
            { label: 'Severity', value: String(obj.severity ?? 'HIGH') },
            { label: 'Waybill', value: 'Unlinked event' },
          ],
        });
      }
    },
    [onEntityClick, theme]
  );

  const maxZoomCap = projection === 'globe' ? 5.0 : 6.0;

  const applyZoomDelta = useCallback(
    (delta: number) => {
      const nextZoom = Math.min(maxZoomCap, Math.max(1.0, viewStateRef.current.zoom + delta));
      viewStateRef.current = { ...viewStateRef.current, zoom: nextZoom };
      setZoomBucket(Math.round(nextZoom * 2) / 2);
      onViewStateChange?.({ zoom: nextZoom, latitude: viewStateRef.current.latitude });
      deckRef.current?.setProps({
        initialViewState: {
          longitude: viewStateRef.current.longitude,
          latitude: viewStateRef.current.latitude,
          zoom: nextZoom,
          transitionDuration: reducedMotion ? 0 : 220,
        },
      });
    },
    [maxZoomCap, onViewStateChange, reducedMotion]
  );

  // Single unified Deck.gl WebGL2 engine switching cleanly between 3D GlobeView and 2D MapView
  useEffect(() => {
    if (!webglOk || !deckCanvasRef.current) return;

    const view =
      projection === 'globe'
        ? new GlobeView({ id: 'globe', resolution: 3 })
        : new MapView({ id: 'mercator', repeat: true });

    const deck = new Deck({
      canvas: deckCanvasRef.current,
      deviceProps: { type: 'webgl' },
      views: view,
      pickingRadius: 6,
      initialViewState: {
        longitude: viewStateRef.current.longitude,
        latitude: viewStateRef.current.latitude,
        zoom:
          projection === 'globe'
            ? Math.min(maxZoomCap, viewStateRef.current.zoom)
            : Math.min(maxZoomCap, Math.max(1.2, viewStateRef.current.zoom)),
        minZoom: 1.0,
        maxZoom: maxZoomCap,
      },
      controller: {
        scrollZoom: { speed: 0.0045, smooth: true },
        dragPan: true,
        dragRotate: projection === 'globe',
        doubleClickZoom: true,
        touchZoom: true,
        touchRotate: projection === 'globe',
        inertia: true,
      },
      effects: projection === 'globe' ? [cfg.lightingEffect] : [],
      layers: deckLayers,
      onViewStateChange: ({ viewState }) => {
        const vs = viewState as { longitude: number; latitude: number; zoom: number };
        viewStateRef.current = { longitude: vs.longitude, latitude: vs.latitude, zoom: vs.zoom };
        const bucket = Math.round(vs.zoom * 2) / 2;
        setZoomBucket((prev) => (prev === bucket ? prev : bucket));
        if (!viewEmitTimerRef.current && onViewStateChange) {
          viewEmitTimerRef.current = setTimeout(() => {
            viewEmitTimerRef.current = null;
            onViewStateChange({
              zoom: viewStateRef.current.zoom,
              latitude: viewStateRef.current.latitude,
            });
          }, 120);
        }
      },
      onHover: handlePickingHover,
      onClick: handlePickingClick,
      getCursor: ({ isHovering }) => (isHovering ? 'pointer' : 'grab'),
    });
    deckRef.current = deck;

    return () => {
      deck.finalize();
      deckRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projection, webglOk]);

  useEffect(() => {
    if (!deckRef.current) return;
    deckRef.current.setProps({
      effects: projection === 'globe' ? [cfg.lightingEffect] : [],
      layers: deckLayers,
      onHover: handlePickingHover,
      onClick: handlePickingClick,
    });
  }, [projection, cfg, deckLayers, handlePickingHover, handlePickingClick]);

  useEffect(() => {
    if (!flyToLocation || !deckRef.current) return;
    const duration = reducedMotion ? 0 : 650;
    const targetZoom = flyToLocation.zoom ?? (projection === 'globe' ? 3.0 : 3.8);
    const clampedZoom = Math.min(maxZoomCap, Math.max(1.0, targetZoom));
    deckRef.current.setProps({
      initialViewState: {
        longitude: flyToLocation.lng,
        latitude: flyToLocation.lat,
        zoom: clampedZoom,
        transitionDuration: duration,
      },
    });
    viewStateRef.current = {
      longitude: flyToLocation.lng,
      latitude: flyToLocation.lat,
      zoom: clampedZoom,
    };
    setZoomBucket(Math.round(clampedZoom * 2) / 2);
  }, [flyToLocation, projection, reducedMotion]);

  // 2D Canvas Orthographic Fallback when WebGL2 is unavailable
  useEffect(() => {
    if (webglOk || projection !== 'globe' || !fallbackCanvasRef.current) return;
    const canvas = fallbackCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth || 640;
    const h = canvas.clientHeight || 520;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) * 0.42;

    ctx.fillStyle = cfg.spaceBackground;
    ctx.fillRect(0, 0, w, h);

    if (theme === 'night') {
      const glow = ctx.createRadialGradient(cx, cy, R * 0.92, cx, cy, R * 1.18);
      glow.addColorStop(0, 'rgba(80, 156, 255, 0.28)');
      glow.addColorStop(1, 'rgba(12, 16, 33, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.18, 0, Math.PI * 2);
      ctx.fill();
    }

    const oceanGrad = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.08, cx, cy, R);
    if (theme === 'night') {
      oceanGrad.addColorStop(0, '#264694');
      oceanGrad.addColorStop(0.6, cfg.oceanHex);
      oceanGrad.addColorStop(1, '#0C1634');
    } else {
      oceanGrad.addColorStop(0, '#EDF4FA');
      oceanGrad.addColorStop(0.6, cfg.oceanHex);
      oceanGrad.addColorStop(1, '#A9C4DC');
    }
    ctx.fillStyle = oceanGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();

    const rotLon = (viewStateRef.current.longitude * Math.PI) / 180;
    const rotLat = (viewStateRef.current.latitude * Math.PI) / 180;
    const proj = (lng: number, lat: number) => {
      const lam = (lng * Math.PI) / 180 - rotLon;
      const phi = (lat * Math.PI) / 180;
      const cosc =
        Math.sin(rotLat) * Math.sin(phi) + Math.cos(rotLat) * Math.cos(phi) * Math.cos(lam);
      return {
        x: cx + R * Math.cos(phi) * Math.sin(lam),
        y:
          cy -
          R *
            (Math.cos(rotLat) * Math.sin(phi) -
              Math.sin(rotLat) * Math.cos(phi) * Math.cos(lam)),
        vis: cosc >= 0,
      };
    };

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();

    if (landGeo?.features) {
      ctx.fillStyle = cfg.landHex;
      ctx.strokeStyle = cfg.coastlineHex;
      ctx.lineWidth = 0.75;
      for (const f of landGeo.features) {
        const g = f.geometry;
        if (!g) continue;
        const polys =
          g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
        for (const poly of polys) {
          const ring = poly[0] as [number, number][] | undefined;
          if (!ring) continue;
          ctx.beginPath();
          let started = false;
          for (const [lng, lat] of ring) {
            const pt = proj(lng, lat);
            if (pt.vis) {
              if (!started) {
                ctx.moveTo(pt.x, pt.y);
                started = true;
              } else {
                ctx.lineTo(pt.x, pt.y);
              }
            }
          }
          if (started) {
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
          }
        }
      }
    }

    for (const r of surfaceRoutes) {
      const c = getTrajectoryRgba(r.mode, theme, r.disrupted, 235);
      ctx.beginPath();
      let started = false;
      for (const [lng, lat] of r.coords) {
        const pt = proj(lng, lat);
        if (pt.vis) {
          if (!started) {
            ctx.moveTo(pt.x, pt.y);
            started = true;
          } else {
            ctx.lineTo(pt.x, pt.y);
          }
        } else {
          started = false;
        }
      }
      ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${c[3] / 255})`;
      ctx.lineWidth = r.shipmentId === selectedShipmentId ? 3.2 : 1.9;
      ctx.stroke();
    }

    for (const a of liveAssets) {
      const pt = proj(a.lng, a.lat);
      if (!pt.vis) continue;
      drawFreightIconOnCanvas(
        ctx,
        a.mode,
        pt.x,
        pt.y,
        a.shipmentId === selectedShipmentId ? 26 : 20,
        a.heading,
        theme,
        a.disrupted
      );
    }

    ctx.restore();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.strokeStyle =
      theme === 'night' ? 'rgba(80, 156, 255, 0.52)' : 'rgba(37, 70, 133, 0.28)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }, [webglOk, projection, theme, cfg, landGeo, surfaceRoutes, liveAssets, selectedShipmentId]);

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full overflow-hidden rounded-[8px] border overscroll-contain touch-none select-none"
      style={{
        backgroundColor: cfg.spaceBackground,
        borderColor: 'var(--border)',
      }}
    >
      {/* Subtle deep-space bloom ONLY in Night mode (zero muddy light-mode washout!) */}
      {projection === 'globe' && theme === 'night' && (
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 50% 50%, rgba(40,86,188,0.22) 0%, rgba(16,28,64,0.14) 48%, rgba(12,16,33,0) 70%)',
          }}
          aria-hidden="true"
        />
      )}

      {webglOk && (
        <canvas
          key={`deck-${projection}`}
          ref={deckCanvasRef}
          className="w-full h-full block"
        />
      )}
      {!webglOk && (
        <canvas
          key="fallback-globe-canvas"
          ref={fallbackCanvasRef}
          className="w-full h-full block"
        />
      )}

      {/* Zoom Controls (crisp laptop trackpad & mouse aid) */}
      <div
        className="absolute right-3 bottom-12 z-20 flex flex-col rounded-[6px] border overflow-hidden"
        style={{
          backgroundColor: 'var(--surface-glass)',
          borderColor: 'var(--border)',
          backdropFilter: 'blur(8px)',
        }}
      >
        <button
          type="button"
          onClick={() => applyZoomDelta(0.45)}
          aria-label="Zoom in"
          title="Zoom in"
          className="w-7 h-7 flex items-center justify-center border-b cursor-pointer transition-colors hover:bg-[var(--surface-solid)]"
          style={{ borderColor: 'var(--border)', color: 'var(--ink-loud)' }}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => applyZoomDelta(-0.45)}
          aria-label="Zoom out"
          title="Zoom out"
          className="w-7 h-7 flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--surface-solid)]"
          style={{ color: 'var(--ink-loud)' }}
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
      </div>

      {allRoutes.length === 0 && (
        <div
          className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded-full border font-ui text-[11px] font-medium"
          style={{
            backgroundColor: 'var(--surface-glass)',
            borderColor: 'var(--border)',
            color: 'var(--ink-muted)',
            backdropFilter: 'blur(8px)',
          }}
        >
          Connecting to live corridors…
        </div>
      )}

      {/* Clean Mode Legend */}
      <div
        className="pointer-events-none absolute top-3 right-3 hidden sm:flex items-center gap-3 px-3 py-1.5 rounded-full border font-ui text-[11px] font-medium"
        style={{
          backgroundColor: 'var(--surface-glass)',
          borderColor: 'var(--border)',
          color: 'var(--ink-body)',
          backdropFilter: 'blur(8px)',
        }}
      >
        {(['SEA', 'AIR', 'ROAD', 'RAIL'] as const).map((m) => (
          <span key={m} className="inline-flex items-center gap-1">
            <svg width="11" height="11" viewBox="0 0 64 64" aria-hidden="true">
              {FREIGHT_ICON_GEOMETRY[m].fills.map((d, idx) => (
                <path key={idx} d={d} fill={cfg.trajectoriesHex[m]} />
              ))}
            </svg>
            {m.charAt(0) + m.slice(1).toLowerCase()}
          </span>
        ))}
      </div>

      {/* Selected Non-Shipment Feature Card (ports, warehouses, unlinked live assets) */}
      {selectedFeature && (
        <div
          role="dialog"
          aria-label={`${selectedFeature.kind} details`}
          className="absolute bottom-14 left-3 z-30 w-[236px] rounded-[8px] border p-3 font-ui"
          style={{
            backgroundColor: 'var(--surface-solid)',
            borderColor: 'var(--border-strong)',
            color: 'var(--ink-loud)',
            boxShadow: 'var(--shadow-editorial)',
          }}
        >
          <div className="flex items-start justify-between gap-2 mb-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                {selectedFeature.accent && (
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: selectedFeature.accent }}
                  />
                )}
                <span className="text-[10.5px] font-medium" style={{ color: 'var(--ink-muted)' }}>
                  {selectedFeature.kind}
                </span>
              </div>
              <div className="font-display text-[13.5px] font-semibold leading-tight mt-0.5 truncate">
                {selectedFeature.title}
              </div>
              {selectedFeature.subtitle && (
                <div className="font-mono text-[10.5px] mt-0.5 truncate" style={{ color: 'var(--ink-body)' }}>
                  {selectedFeature.subtitle}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSelectedFeature(null)}
              aria-label="Close feature details"
              className="p-0.5 rounded-[4px] cursor-pointer hover:bg-[var(--bg-subtle)] shrink-0"
              style={{ color: 'var(--ink-muted)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="space-y-1 pt-2 border-t text-[11px]" style={{ borderColor: 'var(--border)' }}>
            {selectedFeature.details.map((row) => (
              <div key={row.label} className="flex items-center justify-between gap-2">
                <span style={{ color: 'var(--ink-muted)' }}>{row.label}</span>
                <span className="font-medium tabular-nums truncate" style={{ color: 'var(--ink-loud)' }}>
                  {row.value}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Crisp Hover Tooltip */}
      {hoverTip && (
        <div
          className="pointer-events-none absolute z-30 px-2.5 py-1.5 rounded-[6px] border font-ui max-w-[210px]"
          style={{
            left: hoverTip.x,
            top: hoverTip.y,
            backgroundColor: 'var(--surface-solid)',
            borderColor: 'var(--border-strong)',
            color: 'var(--ink-loud)',
            boxShadow: 'var(--shadow-editorial)',
          }}
        >
          <div className="flex items-center gap-1.5">
            {hoverTip.accent && (
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: hoverTip.accent }}
              />
            )}
            <span className="text-[11.5px] font-semibold truncate">{hoverTip.title}</span>
          </div>
          {hoverTip.lane && (
            <div className="font-mono text-[10px] mt-0.5 truncate" style={{ color: 'var(--ink-body)' }}>
              {hoverTip.lane}
            </div>
          )}
          {hoverTip.meta && (
            <div className="text-[10px] mt-0.5" style={{ color: 'var(--ink-muted)' }}>
              {hoverTip.meta}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
