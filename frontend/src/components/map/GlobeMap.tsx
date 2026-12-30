'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Map as MapLibreMap,
  setWorkerUrl,
  type GeoJSONSource,
  type GeoJSONSourceSpecification,
  type MapLayerMouseEvent,
  type StyleSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { ChevronDown, ChevronUp, Maximize2, Minus, Plus, X } from 'lucide-react';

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
import { getTrajectoryHex } from './globeLighting';
import FallbackWorldMap from './FallbackWorldMap';
import {
  isometricIconId,
  loadAllIsometricMapSprites,
  orientationForHeading,
} from './isometricFreightIcons';
import {
  HUB_ICON_IDS,
  isIcdFacility,
  loadAllHubMapSprites,
  portIconId,
  resolvePortPalette,
  resolveWarehousePalette,
  routeArrowIconId,
  warehouseIconId,
} from './hubIcons';
import { computeSolarTerminator, normalizeMode, type TransportModeKey } from './globeMath';
import {
  buildGreatCircleSegments,
  buildSkyConfig,
  computeGeoBounds,
  extractRouteSegments,
  GLOBAL_CAMERA,
  MAJOR_CHOKEPOINTS,
  MAP_STYLE_URLS,
  MODE_DISPLAY_META,
  projectAndSplitRoute,
  REGION_PRESETS,
  routeMidpoint,
} from './mapGeometry';

if (typeof window !== 'undefined' && typeof setWorkerUrl === 'function') {
  setWorkerUrl('/maplibre-gl-worker.mjs');
}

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
  focusTarget?: { shipmentId: string; ts: number } | null;
  refreshKey?: number;
  onModeFilterChange?: (mode: TransportModeFilter) => void;
  onEntityClick?: (entity: GlobeMapEntityClick | null) => void;
  onEntityCountChange?: (count: number) => void;
  onLayerCountsChange?: (counts: Partial<Record<LayerToggleKey, number>>) => void;
  onMouseCoords?: (coords: { lat: number; lng: number }) => void;
  onViewStateChange?: (vs: { zoom: number; latitude: number }) => void;
  onWebglFallbackChange?: (active: boolean) => void;
}

interface ParsedRoute {
  id: string;
  shipmentId: string;
  legId?: string;
  vesselMmsi?: string;
  mode: TransportModeKey;
  status: string;
  provenance: string;
  segments: [number, number][][];
  origin: string;
  dest: string;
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
  speedKnots: number | null;
  provenance: string;
  disrupted: boolean;
  completedSegments: [number, number][][];
  remainingSegments: [number, number][][];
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
  facilityType?: string;
  typeDescription?: string;
}

interface DisruptionDatum {
  id: string;
  lng: number;
  lat: number;
  severity: string;
  label: string;
  shipmentId: string;
}

interface HoverTipState {
  x: number;
  y: number;
  maxX: number;
  title: string;
  lane?: string;
  meta?: string;
  badge?: string;
  accent?: string;
}

interface SelectedInfoState {
  title: string;
  subtitle?: string;
  details: Array<{ label: string; value: string }>;
  accent?: string;
  kind: string;
}

const ALL_MODES: readonly TransportModeKey[] = ['SEA', 'AIR', 'ROAD', 'RAIL'] as const;

const SRC = {
  terminator: 'nf-terminator-src',
  routesCompleted: 'nf-routes-completed-src',
  routesRemaining: 'nf-routes-remaining-src',
  chokepoints: 'nf-chokepoints-src',
  ports: 'nf-ports-src',
  disruptions: 'nf-disruptions-src',
  assets: 'nf-assets-src',
} as const;

const LYR = {
  terminatorFill: 'nf-terminator-fill',
  routesDisruptedHalo: 'nf-routes-disrupted-halo',
  routesSelectedGlow: 'nf-routes-selected-glow',
  routesSeaCorridor: 'nf-routes-sea-corridor',
  routesCasing: 'nf-routes-casing',
  routesCompleted: 'nf-routes-completed-line',
  routesRemaining: 'nf-routes-remaining-line',
  routesRemainingRoad: 'nf-routes-remaining-road-line',
  routesRoadCenter: 'nf-routes-road-center',
  routesRemainingRail: 'nf-routes-remaining-rail-line',
  routesRailTies: 'nf-routes-rail-ties',
  routesRemainingAir: 'nf-routes-remaining-air-line',
  routesArrows: 'nf-routes-arrows',
  routesHit: 'nf-routes-hit',
  chokepointsSymbol: 'nf-chokepoints-symbol',
  chokepointsDot: 'nf-chokepoints-dot',
  portsDot: 'nf-ports-dot',
  portsLabel: 'nf-ports-label',
  disruptionsOuter: 'nf-disruptions-outer',
  disruptionsCore: 'nf-disruptions-core',
  clustersCircle: 'nf-assets-clusters',
  clustersCount: 'nf-assets-cluster-count',
  assetsIcon: 'nf-assets-icon',
} as const;

const INTERACTIVE_LAYERS = [
  LYR.clustersCircle,
  LYR.assetsIcon,
  LYR.disruptionsCore,
  LYR.disruptionsOuter,
  LYR.portsDot,
  LYR.chokepointsDot,
  LYR.routesHit,
] as const;

function shortRef(id: string): string {
  const clean = String(id || '').replace(/^nf-/i, '').toUpperCase();
  if (!clean) return 'SHIPMENT';
  return clean.length > 10 ? `NF-${clean.slice(0, 8)}` : `NF-${clean}`;
}

function findNearestLocode(
  coord: [number, number],
  nodes: Array<{ locode: string; lng: number; lat: number }>,
  maxDistDeg = 0.8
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

function buildOfflineFallbackStyle(theme: ThemeMode): StyleSpecification {
  const night = theme === 'night';
  return {
    version: 8,
    sources: {
      'nf-offline-land': {
        type: 'geojson',
        data: '/data/world-land-110m.geojson',
      },
    },
    layers: [
      {
        id: 'nf-offline-ocean',
        type: 'background',
        paint: { 'background-color': night ? '#0D1733' : '#C9DCEB' },
      },
      {
        id: 'nf-offline-land-fill',
        type: 'fill',
        source: 'nf-offline-land',
        paint: { 'fill-color': night ? '#142246' : '#F8F6F0' },
      },
      {
        id: 'nf-offline-land-line',
        type: 'line',
        source: 'nf-offline-land',
        paint: {
          'line-color': night ? '#365BA8' : '#7D95B0',
          'line-width': 0.9,
        },
      },
    ],
  };
}

async function registerFreightImages(
  map: MapLibreMap,
  theme: ThemeMode,
  isCurrent: () => boolean
): Promise<void> {
  const [sprites, hubSprites] = await Promise.all([
    loadAllIsometricMapSprites(theme),
    loadAllHubMapSprites(theme),
  ]);
  if (!isCurrent()) return;
  for (const { id, image } of sprites) {
    try {
      if (map.hasImage(id)) map.removeImage(id);
      map.addImage(id, image, { pixelRatio: 2 });
    } catch {
      // Ignore if map was removed or style swapped mid-decode
    }
  }
  for (const { id, image, sdf } of hubSprites) {
    try {
      if (map.hasImage(id)) map.removeImage(id);
      map.addImage(id, image, sdf ? { pixelRatio: 2, sdf: true } : { pixelRatio: 2 });
    } catch {
      // Ignore if map was removed or style swapped mid-decode
    }
  }
}

function shortWarehouseLabel(name: string, locode: string): string {
  const cleanLoc = locode.trim().toUpperCase();
  if (cleanLoc) return cleanLoc;
  const trimmed = name.trim();
  if (trimmed.length <= 16) return trimmed;
  return `${trimmed.slice(0, 14).trim()}…`;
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
    const mode = normalizeMode(String(props.mode ?? props.transport_mode ?? 'SEA'));
    const rawSegments = extractRouteSegments(f.geometry as GeoJSON.Geometry | undefined, 360);
    if (rawSegments.length === 0) continue;

    // For AIR routes, replace straight chord with smooth antimeridian-safe great-circle arc.
    const firstPt = rawSegments[0][0];
    const lastSeg = rawSegments[rawSegments.length - 1];
    const lastPt = lastSeg[lastSeg.length - 1];
    const segments =
      mode === 'AIR' ? buildGreatCircleSegments(firstPt, lastPt, 48) : rawSegments;

    const shipmentId = String(props.shipment_id ?? props.id ?? f.id ?? '');
    const legId = props.leg_id != null ? String(props.leg_id) : undefined;
    const vesselMmsi = props.vessel_mmsi != null ? String(props.vessel_mmsi) : undefined;
    let origin = String(props.origin_locode ?? props.origin ?? '').toUpperCase();
    let dest = String(
      props.destination_locode ?? props.dest_locode ?? props.destination ?? ''
    ).toUpperCase();
    if (!origin && lookupNodes.length > 0) origin = findNearestLocode(firstPt, lookupNodes);
    if (!dest && lookupNodes.length > 0) dest = findNearestLocode(lastPt, lookupNodes);

    const status = String(props.status ?? '').toUpperCase();
    const provenance = String(props.provenance ?? 'DERIVED').toUpperCase();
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
      status,
      provenance,
      segments,
      origin,
      dest,
      disrupted,
      label: origin && dest ? `${origin} → ${dest}` : shortRef(shipmentId),
    });
  }
  return out;
}

function emptyFeatureCollection(): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

function ensureSource(map: MapLibreMap, id: string, spec: GeoJSONSourceSpecification): void {
  if (!map.getSource(id)) {
    map.addSource(id, spec);
  }
}

function setSourceData(map: MapLibreMap, id: string, data: GeoJSON.FeatureCollection): void {
  const src = map.getSource(id) as GeoJSONSource | undefined;
  if (src && typeof src.setData === 'function') {
    src.setData(data);
  }
}

function syncBasemapSymbolVisibility(map: MapLibreMap, showLabels: boolean): void {
  const style = map.getStyle();
  if (!style?.layers) return;
  for (const layer of style.layers) {
    if (layer.id.startsWith('nf-')) continue;
    if (layer.type === 'symbol') {
      try {
        map.setLayoutProperty(layer.id, 'visibility', showLabels ? 'visible' : 'none');
      } catch {
        // Ignore read-only or incompatible style layers
      }
    }
  }
}

function ensureOperationalLayers(map: MapLibreMap, theme: ThemeMode): void {
  const night = theme === 'night';
  const labelColor = night ? '#DCE6F7' : '#1E2430';
  const labelHalo = night ? 'rgba(9,15,30,0.92)' : 'rgba(255,253,248,0.92)';
  const casingColor = night ? 'rgba(8,14,28,0.78)' : 'rgba(255,253,248,0.88)';
  const roadCenterColor = night ? 'rgba(232,244,255,0.44)' : 'rgba(255,255,255,0.78)';

  ensureSource(map, SRC.terminator, { type: 'geojson', data: emptyFeatureCollection() });
  ensureSource(map, SRC.routesCompleted, { type: 'geojson', data: emptyFeatureCollection() });
  ensureSource(map, SRC.routesRemaining, { type: 'geojson', data: emptyFeatureCollection() });
  ensureSource(map, SRC.chokepoints, { type: 'geojson', data: emptyFeatureCollection() });
  ensureSource(map, SRC.ports, { type: 'geojson', data: emptyFeatureCollection() });
  ensureSource(map, SRC.disruptions, { type: 'geojson', data: emptyFeatureCollection() });
  ensureSource(map, SRC.assets, {
    type: 'geojson',
    data: emptyFeatureCollection(),
    cluster: true,
    clusterMaxZoom: 3,
    clusterRadius: 28,
    clusterProperties: {
      alertCount: ['+', ['case', ['==', ['get', 'disrupted'], true], 1, 0]],
    },
  });

  if (!map.getLayer(LYR.terminatorFill)) {
    map.addLayer({
      id: LYR.terminatorFill,
      type: 'fill',
      source: SRC.terminator,
      paint: {
        'fill-color': night ? '#02050E' : '#1C2A45',
        'fill-opacity': night ? 0.28 : 0.08,
      },
    });
  }

  // Subtle crimson halo behind disrupted corridors (editorial alert emphasis)
  if (!map.getLayer(LYR.routesDisruptedHalo)) {
    map.addLayer({
      id: LYR.routesDisruptedHalo,
      type: 'line',
      source: SRC.routesRemaining,
      filter: ['all', ['==', ['get', 'disrupted'], true], ['!=', ['get', 'selected'], true]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': night ? '#E54D62' : '#B63245',
        'line-width': ['interpolate', ['linear'], ['zoom'], 1, 5.5, 6, 8.5, 10, 11],
        'line-opacity': night ? 0.26 : 0.16,
        'line-blur': 2.5,
      },
    });
  }

  // Soft outer glow behind the active selected corridor
  if (!map.getLayer(LYR.routesSelectedGlow)) {
    map.addLayer({
      id: LYR.routesSelectedGlow,
      type: 'line',
      source: SRC.routesRemaining,
      filter: ['==', ['get', 'selected'], true],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 1, 8, 6, 12, 10, 15],
        'line-opacity': night ? 0.36 : 0.22,
        'line-blur': 3,
      },
    });
  }

  // Soft translucent shipping-lane ribbon beneath SEA routes (traffic separation feel)
  if (!map.getLayer(LYR.routesSeaCorridor)) {
    map.addLayer({
      id: LYR.routesSeaCorridor,
      type: 'line',
      source: SRC.routesRemaining,
      filter: ['==', ['get', 'mode'], 'SEA'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1,
          ['case', ['==', ['get', 'selected'], true], 7.4, 5.2],
          6,
          ['case', ['==', ['get', 'selected'], true], 10.6, 7.6],
          10,
          ['case', ['==', ['get', 'selected'], true], 13.5, 9.8],
        ],
        'line-opacity': night ? 0.15 : 0.13,
      },
    });
  }

  // Crisp ground-separation casing ONLY for overland ROAD & RAIL corridors
  if (!map.getLayer(LYR.routesCasing)) {
    map.addLayer({
      id: LYR.routesCasing,
      type: 'line',
      source: SRC.routesRemaining,
      filter: ['in', ['get', 'mode'], ['literal', ['ROAD', 'RAIL']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': casingColor,
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1,
          ['case', ['==', ['get', 'selected'], true], 5.6, 3.6],
          6,
          ['case', ['==', ['get', 'selected'], true], 7.8, 5.4],
          10,
          ['case', ['==', ['get', 'selected'], true], 9.8, 6.8],
        ],
        'line-opacity': night ? 0.8 : 0.92,
      },
    });
  }

  // Completed leg wake / history (recessed, delicate dash for clear contrast vs remaining)
  if (!map.getLayer(LYR.routesCompleted)) {
    map.addLayer({
      id: LYR.routesCompleted,
      type: 'line',
      source: SRC.routesCompleted,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1,
          ['case', ['==', ['get', 'selected'], true], 2.4, 1.5],
          6,
          ['case', ['==', ['get', 'selected'], true], 3.4, 2.2],
          10,
          ['case', ['==', ['get', 'selected'], true], 4.2, 2.8],
        ],
        'line-opacity': night ? 0.4 : 0.36,
        'line-dasharray': [1.6, 2.4],
      },
    });
  }

  // SEA primary lane
  if (!map.getLayer(LYR.routesRemaining)) {
    map.addLayer({
      id: LYR.routesRemaining,
      type: 'line',
      source: SRC.routesRemaining,
      filter: ['==', ['get', 'mode'], 'SEA'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1,
          ['case', ['==', ['get', 'selected'], true], 3.2, 1.9],
          6,
          ['case', ['==', ['get', 'selected'], true], 4.6, 2.8],
          10,
          ['case', ['==', ['get', 'selected'], true], 5.8, 3.8],
        ],
        'line-opacity': [
          'case',
          ['==', ['get', 'selected'], true],
          1.0,
          ['==', ['get', 'disrupted'], true],
          0.95,
          0.84,
        ],
      },
    });
  }

  // ROAD smooth highway corridor
  if (!map.getLayer(LYR.routesRemainingRoad)) {
    map.addLayer({
      id: LYR.routesRemainingRoad,
      type: 'line',
      source: SRC.routesRemaining,
      filter: ['==', ['get', 'mode'], 'ROAD'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1,
          ['case', ['==', ['get', 'selected'], true], 3.4, 2.1],
          6,
          ['case', ['==', ['get', 'selected'], true], 5.0, 3.2],
          10,
          ['case', ['==', ['get', 'selected'], true], 6.4, 4.2],
        ],
        'line-opacity': [
          'case',
          ['==', ['get', 'selected'], true],
          1.0,
          ['==', ['get', 'disrupted'], true],
          0.95,
          0.9,
        ],
      },
    });
  }

  // ROAD subtle dashed centerline (reveals at regional zoom for authentic highway feel)
  if (!map.getLayer(LYR.routesRoadCenter)) {
    map.addLayer({
      id: LYR.routesRoadCenter,
      type: 'line',
      source: SRC.routesRemaining,
      filter: ['==', ['get', 'mode'], 'ROAD'],
      minzoom: 3.0,
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: {
        'line-color': roadCenterColor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.7, 8, 1.1],
        'line-dasharray': [3, 3],
      },
    });
  }

  // RAIL continuous track spine
  if (!map.getLayer(LYR.routesRemainingRail)) {
    map.addLayer({
      id: LYR.routesRemainingRail,
      type: 'line',
      source: SRC.routesRemaining,
      filter: ['==', ['get', 'mode'], 'RAIL'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1,
          ['case', ['==', ['get', 'selected'], true], 2.8, 1.8],
          6,
          ['case', ['==', ['get', 'selected'], true], 3.8, 2.5],
          10,
          ['case', ['==', ['get', 'selected'], true], 4.8, 3.2],
        ],
        'line-opacity': [
          'case',
          ['==', ['get', 'selected'], true],
          1.0,
          ['==', ['get', 'disrupted'], true],
          0.95,
          0.88,
        ],
      },
    });
  }

  // RAIL perpendicular crosstie ticks (classic atlas railroad symbol)
  if (!map.getLayer(LYR.routesRailTies)) {
    map.addLayer({
      id: LYR.routesRailTies,
      type: 'line',
      source: SRC.routesRemaining,
      filter: ['==', ['get', 'mode'], 'RAIL'],
      layout: { 'line-cap': 'butt', 'line-join': 'miter' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1,
          ['case', ['==', ['get', 'selected'], true], 6.4, 4.8],
          6,
          ['case', ['==', ['get', 'selected'], true], 8.6, 6.8],
          10,
          ['case', ['==', ['get', 'selected'], true], 10.6, 8.6],
        ],
        'line-opacity': night ? 0.68 : 0.72,
        'line-dasharray': [0.28, 1.85],
      },
    });
  }

  // AIR crisp dashed great-circle arc (no heavy solid casing)
  if (!map.getLayer(LYR.routesRemainingAir)) {
    map.addLayer({
      id: LYR.routesRemainingAir,
      type: 'line',
      source: SRC.routesRemaining,
      filter: ['==', ['get', 'mode'], 'AIR'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1,
          ['case', ['==', ['get', 'selected'], true], 2.8, 1.6],
          6,
          ['case', ['==', ['get', 'selected'], true], 3.8, 2.2],
          10,
          ['case', ['==', ['get', 'selected'], true], 4.8, 3.0],
        ],
        'line-opacity': [
          'case',
          ['==', ['get', 'selected'], true],
          0.98,
          0.84,
        ],
        'line-dasharray': [2.6, 2.2],
      },
    });
  }

  // Directional flow chevrons along remaining corridors (origin -> destination)
  if (!map.getLayer(LYR.routesArrows)) {
    map.addLayer({
      id: LYR.routesArrows,
      type: 'symbol',
      source: SRC.routesRemaining,
      minzoom: 1.75,
      layout: {
        visibility: 'none',
        'symbol-placement': 'line',
        'symbol-spacing': ['interpolate', ['linear'], ['zoom'], 1.75, 115, 6, 130, 10, 160],
        'icon-image': ['get', 'arrowIconId'],
        'icon-size': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1.75,
          ['case', ['==', ['get', 'selected'], true], 0.44, 0.36],
          6,
          ['case', ['==', ['get', 'selected'], true], 0.54, 0.44],
          10,
          ['case', ['==', ['get', 'selected'], true], 0.62, 0.52],
        ],
        'icon-rotation-alignment': 'map',
        'icon-keep-upright': false,
        'icon-allow-overlap': false,
        'icon-padding': 4,
      },
      paint: {
        'icon-opacity': [
          'case',
          ['==', ['get', 'selected'], true],
          0.98,
          0.84,
        ],
      },
    });
  }

  // Invisible wider hit target for effortless route clicking/hovering
  if (!map.getLayer(LYR.routesHit)) {
    map.addLayer({
      id: LYR.routesHit,
      type: 'line',
      source: SRC.routesRemaining,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': 'transparent',
        'line-width': 16,
        'line-opacity': 0,
      },
    });
  }

  // Maritime chokepoints: subtle diamond navigation beacons
  if (!map.getLayer(LYR.chokepointsDot)) {
    map.addLayer({
      id: LYR.chokepointsDot,
      type: 'symbol',
      source: SRC.chokepoints,
      layout: {
        'icon-image': HUB_ICON_IDS.chokepoint,
        'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.32, 5, 0.44, 9, 0.54],
        'icon-allow-overlap': true,
        'icon-ignore-placement': false,
        'icon-padding': 1,
      },
    });
  }

  if (!map.getLayer(LYR.chokepointsSymbol)) {
    map.addLayer({
      id: LYR.chokepointsSymbol,
      type: 'symbol',
      source: SRC.chokepoints,
      minzoom: 2.3,
      layout: {
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Regular'],
        'text-size': 10,
        'text-offset': [0, 1.05],
        'text-anchor': 'top',
        'text-optional': true,
        'text-padding': 3,
      },
      paint: {
        'text-color': night ? '#E8C675' : '#7C3E12',
        'text-halo-color': labelHalo,
        'text-halo-width': 1.4,
      },
    });
  }

  // Ports (anchor badge) & warehouses/ICDs (pitched-roof depot badge)
  // Always keep hub icons visible so labels never float orphaned without their icon.
  if (!map.getLayer(LYR.portsDot)) {
    map.addLayer({
      id: LYR.portsDot,
      type: 'symbol',
      source: SRC.ports,
      layout: {
        'icon-image': ['get', 'iconId'],
        'icon-size': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1,
          ['case', ['==', ['get', 'kind'], 'warehouse'], 0.26, 0.3],
          5,
          ['case', ['==', ['get', 'kind'], 'warehouse'], 0.34, 0.38],
          9,
          ['case', ['==', ['get', 'kind'], 'warehouse'], 0.46, 0.5],
        ],
        'symbol-sort-key': ['get', 'sortKey'],
        'icon-allow-overlap': true,
        'icon-ignore-placement': false,
        'icon-padding': 1,
        'icon-rotation-alignment': 'viewport',
        'icon-pitch-alignment': 'viewport',
      },
    });
  }

  if (!map.getLayer(LYR.portsLabel)) {
    map.addLayer({
      id: LYR.portsLabel,
      type: 'symbol',
      source: SRC.ports,
      minzoom: 2.4,
      layout: {
        'text-field': ['coalesce', ['get', 'displayLabel'], ['get', 'locode'], ['get', 'name']],
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 2.4, 9.2, 6, 10.8],
        'text-variable-anchor': [
          'top',
          'right',
          'left',
          'bottom',
          'top-left',
          'top-right',
          'bottom-left',
          'bottom-right',
        ],
        'text-radial-offset': ['interpolate', ['linear'], ['zoom'], 2.4, 1.05, 6, 1.15, 9, 1.25],
        'text-justify': 'auto',
        'text-optional': true,
        'text-padding': 2,
        'symbol-sort-key': ['get', 'sortKey'],
      },
      paint: {
        'text-color': labelColor,
        'text-halo-color': labelHalo,
        'text-halo-width': 1.5,
      },
    });
  }

  if (!map.getLayer(LYR.disruptionsOuter)) {
    map.addLayer({
      id: LYR.disruptionsOuter,
      type: 'circle',
      source: SRC.disruptions,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 11, 6, 15, 10, 19],
        'circle-color': night ? '#E54D62' : '#B63245',
        'circle-opacity': 0.22,
        'circle-stroke-width': 1.4,
        'circle-stroke-color': night ? '#FF6B7F' : '#B63245',
        'circle-stroke-opacity': 0.85,
      },
    });
  }

  if (!map.getLayer(LYR.disruptionsCore)) {
    map.addLayer({
      id: LYR.disruptionsCore,
      type: 'circle',
      source: SRC.disruptions,
      paint: {
        'circle-radius': 4.6,
        'circle-color': night ? '#E54D62' : '#B63245',
        'circle-stroke-width': 1.6,
        'circle-stroke-color': '#FFFFFF',
      },
    });
  }

  if (!map.getLayer(LYR.clustersCircle)) {
    map.addLayer({
      id: LYR.clustersCircle,
      type: 'circle',
      source: SRC.assets,
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': [
          'case',
          ['>', ['get', 'alertCount'], 0],
          night ? '#3B1822' : '#FBEAED',
          night ? '#13213F' : '#FFFFFF',
        ],
        'circle-radius': ['step', ['get', 'point_count'], 13, 6, 16, 15, 19],
        'circle-stroke-width': 2.0,
        'circle-stroke-color': [
          'case',
          ['>', ['get', 'alertCount'], 0],
          night ? '#E54D62' : '#B63245',
          night ? '#509CFF' : '#2E6B9E',
        ],
      },
    });
  }

  if (!map.getLayer(LYR.clustersCount)) {
    map.addLayer({
      id: LYR.clustersCount,
      type: 'symbol',
      source: SRC.assets,
      filter: ['has', 'point_count'],
      layout: {
        'text-field': ['get', 'point_count_abbreviated'],
        'text-font': ['Noto Sans Bold'],
        'text-size': 10.5,
        'text-allow-overlap': true,
      },
      paint: {
        'text-color': [
          'case',
          ['>', ['get', 'alertCount'], 0],
          night ? '#FF9AA8' : '#8F1D2C',
          night ? '#E6EEFA' : '#1C1B18',
        ],
      },
    });
  }

  // Right-sized isometric freight sprites (logical 64px canvas -> ~18px z1, ~22px z4, ~36px z8)
  if (!map.getLayer(LYR.assetsIcon)) {
    map.addLayer({
      id: LYR.assetsIcon,
      type: 'symbol',
      source: SRC.assets,
      filter: ['!', ['has', 'point_count']],
      layout: {
        'icon-image': ['get', 'iconId'],
        'icon-rotate': ['coalesce', ['get', 'rotateDeg'], 0],
        'icon-size': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1,
          ['case', ['==', ['get', 'selected'], true], 0.36, 0.28],
          4,
          ['case', ['==', ['get', 'selected'], true], 0.44, 0.34],
          8,
          ['case', ['==', ['get', 'selected'], true], 0.66, 0.56],
          12,
          ['case', ['==', ['get', 'selected'], true], 0.8, 0.7],
        ],
        'icon-rotation-alignment': 'viewport',
        'icon-pitch-alignment': 'viewport',
        'icon-allow-overlap': true,
        'icon-ignore-placement': false,
        'icon-padding': 0,
      },
    });
  }
}

export default function GlobeMap({
  activeLayers,
  projection,
  theme,
  selectedShipmentId = null,
  modeFilter = 'ALL',
  flyToLocation = null,
  focusTarget = null,
  refreshKey = 0,
  onModeFilterChange,
  onEntityClick,
  onEntityCountChange,
  onLayerCountsChange,
  onMouseCoords,
  onViewStateChange,
  onWebglFallbackChange,
}: GlobeMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const styleReadyRef = useRef(false);
  const spritesReadyRef = useRef(false);
  const fallbackUsedRef = useRef(false);
  const currentStyleThemeRef = useRef<ThemeMode>(theme);
  const appliedProjectionRef = useRef<MapProjection | null>(null);
  const appliedSkyThemeRef = useRef<ThemeMode | null>(null);
  const projectionRef = useRef<MapProjection>(projection);
  const themeRef = useRef<ThemeMode>(theme);
  const reducedMotion = useReducedMotionPref();

  const [styleVersion, setStyleVersion] = useState(0);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [fallbackZoomOverride, setFallbackZoomOverride] = useState<{ delta: number; ts: number } | null>(null);
  const fallbackResetRef = useRef<(() => void) | null>(null);
  const fallbackFlyToRef = useRef<((lng: number, lat: number, zoom?: number) => void) | null>(null);
  const [legendExpanded, setLegendExpanded] = useState(true);
  const [routesFc, setRoutesFc] = useState<RouteFeatureCollection | null>(null);
  const [portsFc, setPortsFc] = useState<PortFeatureCollection | null>(null);
  const [warehousesFc, setWarehousesFc] = useState<WarehouseFeatureCollection | null>(null);
  const [disruptions, setDisruptions] = useState<Disruption[]>([]);
  const [openAlerts, setOpenAlerts] = useState<Alert[]>([]);
  const [snapshotPositions, setSnapshotPositions] = useState<PositionOut[]>([]);
  const [ssePositions, setSsePositions] = useState<PositionReport[]>([]);
  const [hoverTip, setHoverTip] = useState<HoverTipState | null>(null);
  const [selectedInfo, setSelectedInfo] = useState<SelectedInfoState | null>(null);

  const sseThrottleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestSseMapRef = useRef<Record<string, PositionReport>>({});
  const hoverCoordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevModeFilterRef = useRef<TransportModeFilter>(modeFilter);

  // Refs to keep MapLibre event listeners free of stale closures
  const onEntityClickRef = useRef(onEntityClick);
  const onMouseCoordsRef = useRef(onMouseCoords);
  const onViewStateChangeRef = useRef(onViewStateChange);
  const activeLayersRef = useRef(activeLayers);

  useEffect(() => {
    projectionRef.current = projection;
  }, [projection]);
  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);
  useEffect(() => {
    onEntityClickRef.current = onEntityClick;
  }, [onEntityClick]);
  useEffect(() => {
    onMouseCoordsRef.current = onMouseCoords;
  }, [onMouseCoords]);
  useEffect(() => {
    onViewStateChangeRef.current = onViewStateChange;
  }, [onViewStateChange]);
  useEffect(() => {
    activeLayersRef.current = activeLayers;
  }, [activeLayers]);
  useEffect(() => {
    onWebglFallbackChange?.(Boolean(webglError));
  }, [webglError, onWebglFallbackChange]);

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
      if (hoverCoordTimerRef.current) clearTimeout(hoverCoordTimerRef.current);
    };
  }, []);

  useSSEPositions({
    enabled: true,
    emitReactState: false,
    onPositionsUpdate: handlePositionsUpdate,
  });

  // Load real backend map datasets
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

  const routeLookup = useMemo(() => {
    const byLeg = new Map<string, ParsedRoute>();
    const byVessel = new Map<string, ParsedRoute>();
    const byShipment = new Map<string, ParsedRoute>();
    for (const r of allRoutes) {
      if (r.legId) byLeg.set(r.legId, r);
      if (r.vesselMmsi) byVessel.set(r.vesselMmsi, r);
      if (r.shipmentId && !byShipment.has(r.shipmentId)) byShipment.set(r.shipmentId, r);
    }
    return { byLeg, byVessel, byShipment };
  }, [allRoutes]);

  // All live + route-derived assets (unfiltered by mode so legend shows true counts per mode!)
  const allAssets = useMemo<LiveAssetDatum[]>(() => {
    const out: LiveAssetDatum[] = [];
    const coveredShipments = new Set<string>();
    const sourceList = ssePositions.length > 0 ? ssePositions : snapshotPositions;

    for (const pos of sourceList) {
      const raw = pos as unknown as Record<string, unknown>;
      const rawLat = Number(raw.lat ?? raw.latitude);
      const rawLng = Number(raw.lon ?? raw.longitude);
      if (!Number.isFinite(rawLat) || !Number.isFinite(rawLng)) continue;

      const assetId = String(pos.asset_id ?? '');
      const rawShipmentId = raw.shipment_id ? String(raw.shipment_id) : '';
      const matchedRoute =
        (rawShipmentId && routeLookup.byShipment.get(rawShipmentId)) ||
        routeLookup.byLeg.get(assetId) ||
        routeLookup.byVessel.get(assetId) ||
        undefined;

      // Only render position pings anchored to a visible corridor geometry so vessels
      // never float orphaned in open ocean without a path underneath them.
      if (!matchedRoute || matchedRoute.segments.length === 0) continue;

      const split = projectAndSplitRoute(matchedRoute.segments, rawLng, rawLat);
      if (!split || split.distSq >= 25) continue;

      const resolvedMode = matchedRoute.mode;
      const lng = split.lng;
      const lat = split.lat;
      const completedSegments = split.completed;
      const remainingSegments = split.remaining;
      const heading = Number.isFinite(split.heading)
        ? split.heading
        : Number(pos.heading_deg ?? 0);

      const finalShipmentId = rawShipmentId || matchedRoute.shipmentId || '';
      if (finalShipmentId) coveredShipments.add(finalShipmentId);

      out.push({
        id: assetId || `pos-${out.length}`,
        shipmentId: finalShipmentId,
        linked: Boolean(finalShipmentId),
        mode: resolvedMode,
        lng,
        lat,
        heading: Number.isFinite(heading) ? heading : 0,
        label: finalShipmentId ? shortRef(finalShipmentId) : assetId || 'Live asset',
        lane: matchedRoute?.label || `${MODE_DISPLAY_META[resolvedMode].label} corridor`,
        speedKnots:
          pos.speed_knots != null && Number.isFinite(Number(pos.speed_knots))
            ? Number(pos.speed_knots)
            : null,
        provenance: String(pos.provenance || 'REAL').toUpperCase(),
        disrupted: finalShipmentId ? disruptedShipmentIds.has(finalShipmentId) : false,
        completedSegments,
        remainingSegments,
      });
    }

    // Add route midpoint markers for shipments that have corridor geometry but no live ping yet
    for (const r of allRoutes) {
      if (r.shipmentId && coveredShipments.has(r.shipmentId)) continue;
      const mid = routeMidpoint(r.segments);
      if (!mid) continue;
      const split = projectAndSplitRoute(r.segments, mid[0], mid[1]);
      out.push({
        id: `route-asset-${r.id}`,
        shipmentId: r.shipmentId,
        linked: Boolean(r.shipmentId),
        mode: r.mode,
        lng: split?.lng ?? mid[0],
        lat: split?.lat ?? mid[1],
        heading: split?.heading ?? 0,
        label: r.shipmentId ? shortRef(r.shipmentId) : r.label,
        lane: r.label,
        speedKnots: null,
        provenance: r.provenance,
        disrupted: r.disrupted,
        completedSegments: split?.completed ?? [],
        remainingSegments: split?.remaining ?? r.segments,
      });
      if (r.shipmentId) coveredShipments.add(r.shipmentId);
    }

    return out;
  }, [ssePositions, snapshotPositions, routeLookup, allRoutes, disruptedShipmentIds]);

  const visibleRoutes = useMemo(() => {
    return allRoutes.filter((r) => {
      if (modeFilter !== 'ALL' && r.mode !== modeFilter) return false;
      if (r.mode === 'AIR' && !activeLayers.flights && modeFilter === 'ALL') return false;
      if (r.mode === 'SEA' && !activeLayers.maritime && !activeLayers.routes) return false;
      if (!activeLayers.routes && r.mode !== 'AIR') return false;
      return true;
    });
  }, [allRoutes, modeFilter, activeLayers.flights, activeLayers.maritime, activeLayers.routes]);

  const visibleAssets = useMemo(() => {
    return allAssets.filter((a) => {
      if (modeFilter !== 'ALL' && a.mode !== modeFilter) return false;
      if (a.mode === 'AIR' && !activeLayers.flights && modeFilter === 'ALL') return false;
      if (a.mode === 'SEA' && !activeLayers.maritime) return false;
      return true;
    });
  }, [allAssets, modeFilter, activeLayers.flights, activeLayers.maritime]);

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
    // Always show real ROAD/RAIL warehouses/ICDs regardless of active_ports_only
    // (active_ports_only filters maritime ports to active corridor endpoints/congested hubs).
    if (warehousesFc?.features) {
      for (const f of warehousesFc.features) {
        const coords = f.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;
        const p = (f.properties ?? {}) as unknown as Record<string, unknown>;
        const whName = String(p.name ?? 'Warehouse');
        const whLocode = String(p.locode ?? '');
        const facilityType = String(p.facility_type ?? 'DISTRIBUTION_CENTER');
        const typeDescription = String(p.type_description ?? 'Regional Freight Hub & Cross-Dock');
        items.push({
          id: String(p.warehouse_id || `wh-${items.length}`),
          locode: shortWarehouseLabel(whName, whLocode),
          name: whName,
          lng: coords[0],
          lat: coords[1],
          congestion: 0,
          isActive: true,
          kind: 'warehouse',
          facilityType,
          typeDescription,
        });
      }
    }
    return items;
  }, [portsFc, warehousesFc, allRoutes, activePortsOnly]);

  const disruptionNodes = useMemo<DisruptionDatum[]>(() => {
    const nodes: DisruptionDatum[] = [];
    for (const a of openAlerts) {
      const rt = routeLookup.byShipment.get(a.shipment_id);
      const mid = rt ? routeMidpoint(rt.segments) : null;
      if (mid) {
        nodes.push({
          id: a.id,
          lng: mid[0],
          lat: mid[1],
          severity: a.severity,
          label: (a.disruption_type || 'Active alert').replaceAll('_', ' '),
          shipmentId: a.shipment_id,
        });
      }
    }
    for (const d of disruptions) {
      const rt = routeLookup.byShipment.get(d.shipment_id);
      const mid = rt ? routeMidpoint(rt.segments) : null;
      if (mid && !nodes.some((n) => n.shipmentId === d.shipment_id)) {
        nodes.push({
          id: d.id,
          lng: mid[0],
          lat: mid[1],
          severity: 'HIGH',
          label: d.description || (d.disruption_type || 'Disruption').replaceAll('_', ' '),
          shipmentId: d.shipment_id,
        });
      }
    }
    return nodes;
  }, [openAlerts, disruptions, routeLookup]);

  // Mode counts for readable top-right legend
  const modeCounts = useMemo(() => {
    const counts: Record<TransportModeKey, { total: number; alerts: number }> = {
      SEA: { total: 0, alerts: 0 },
      AIR: { total: 0, alerts: 0 },
      ROAD: { total: 0, alerts: 0 },
      RAIL: { total: 0, alerts: 0 },
    };
    for (const a of allAssets) {
      counts[a.mode].total += 1;
      if (a.disrupted) counts[a.mode].alerts += 1;
    }
    return counts;
  }, [allAssets]);

  // Emit counts upward to Control Tower header & LayerPanel
  useEffect(() => {
    onEntityCountChange?.(visibleAssets.length);
  }, [visibleAssets.length, onEntityCountChange]);

  useEffect(() => {
    onLayerCountsChange?.({
      maritime: allAssets.filter((a) => a.mode === 'SEA').length,
      routes: allRoutes.filter((r) => r.mode !== 'AIR').length,
      ports: (portsFc?.features?.length ?? 0) + (warehousesFc?.features?.length ?? 0),
      active_ports_only: portData.filter((p) => p.kind === 'port' && p.isActive).length,
      disruptions: disruptionNodes.length,
      flights: allRoutes.filter((r) => r.mode === 'AIR').length,
      weather: 0,
    });
  }, [allAssets, allRoutes, portsFc, warehousesFc, portData, disruptionNodes.length, onLayerCountsChange]);

  // Build GeoJSON collections for MapLibre sources
  const routeCollections = useMemo(() => {
    const completedFeatures: GeoJSON.Feature[] = [];
    const remainingFeatures: GeoJSON.Feature[] = [];

    const assetSplitByShipment = new Map<string, LiveAssetDatum>();
    for (const a of visibleAssets) {
      if (a.shipmentId && !assetSplitByShipment.has(a.shipmentId)) {
        assetSplitByShipment.set(a.shipmentId, a);
      }
    }

    for (const r of visibleRoutes) {
      const selected = Boolean(selectedShipmentId && r.shipmentId === selectedShipmentId);
      const color = getTrajectoryHex(r.mode, theme, r.disrupted);
      const baseProps = {
        id: r.id,
        shipmentId: r.shipmentId,
        mode: r.mode,
        label: r.label,
        disrupted: r.disrupted,
        selected,
        color,
        arrowIconId: routeArrowIconId(r.mode, r.disrupted),
        provenance: r.provenance,
      };

      const live = r.shipmentId ? assetSplitByShipment.get(r.shipmentId) : undefined;
      if (live && (live.completedSegments.length > 0 || live.remainingSegments.length > 0)) {
        for (const seg of live.completedSegments) {
          if (seg.length >= 2) {
            completedFeatures.push({
              type: 'Feature',
              properties: baseProps,
              geometry: { type: 'LineString', coordinates: seg },
            });
          }
        }
        for (const seg of live.remainingSegments) {
          if (seg.length >= 2) {
            remainingFeatures.push({
              type: 'Feature',
              properties: baseProps,
              geometry: { type: 'LineString', coordinates: seg },
            });
          }
        }
      } else {
        for (const seg of r.segments) {
          if (seg.length >= 2) {
            remainingFeatures.push({
              type: 'Feature',
              properties: baseProps,
              geometry: { type: 'LineString', coordinates: seg },
            });
          }
        }
      }
    }

    return {
      completed: { type: 'FeatureCollection', features: completedFeatures } as GeoJSON.FeatureCollection,
      remaining: { type: 'FeatureCollection', features: remainingFeatures } as GeoJSON.FeatureCollection,
    };
  }, [visibleRoutes, visibleAssets, selectedShipmentId, theme]);

  const assetsGeoJson = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: visibleAssets.map((a) => {
        const selected = Boolean(selectedShipmentId && a.shipmentId === selectedShipmentId);
        const variant: 'normal' | 'disrupted' | 'selected' = selected
          ? 'selected'
          : a.disrupted
            ? 'disrupted'
            : 'normal';
        const { facing, rotateDeg } = orientationForHeading(a.heading);
        return {
          type: 'Feature',
          properties: {
            id: a.id,
            shipmentId: a.shipmentId,
            mode: a.mode,
            heading: a.heading,
            facing,
            rotateDeg,
            label: a.label,
            lane: a.lane,
            speedKnots: a.speedKnots,
            provenance: a.provenance,
            disrupted: a.disrupted,
            selected,
            iconId: isometricIconId(a.mode, facing, variant),
          },
          geometry: { type: 'Point', coordinates: [a.lng, a.lat] },
        };
      }),
    }),
    [visibleAssets, selectedShipmentId]
  );

  const fallbackRoutes = useMemo(() => {
    const assetSplitByShipment = new Map<string, LiveAssetDatum>();
    for (const a of visibleAssets) {
      if (a.shipmentId && !assetSplitByShipment.has(a.shipmentId)) {
        assetSplitByShipment.set(a.shipmentId, a);
      }
    }
    return visibleRoutes.map((r) => {
      const live = r.shipmentId ? assetSplitByShipment.get(r.shipmentId) : undefined;
      return {
        ...r,
        completedSegments: live?.completedSegments,
        remainingSegments:
          live && live.remainingSegments.length > 0 ? live.remainingSegments : r.segments,
      };
    });
  }, [visibleRoutes, visibleAssets]);

  const portsGeoJson = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: activeLayers.ports
        ? portData.map((p) => {
            const isWh = p.kind === 'warehouse';
            const status =
              p.congestion >= 1.4 ? 'congested' : p.isActive ? 'active' : 'normal';
            const iconId = isWh
              ? warehouseIconId(p.facilityType)
              : portIconId(status);
            // Lower sortKey wins collision priority: congested ports -> active ports -> warehouses -> monitored ports
            const sortKey = isWh
              ? 3
              : status === 'congested'
                ? 1
                : status === 'active'
                  ? 2
                  : 4;
            return {
              type: 'Feature',
              properties: {
                id: p.id,
                locode: p.locode,
                displayLabel: p.locode || p.name,
                name: p.name,
                congestion: p.congestion,
                isActive: p.isActive,
                kind: p.kind,
                facilityType: p.facilityType ?? '',
                typeDescription: p.typeDescription ?? '',
                iconId,
                sortKey,
              },
              geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
            };
          })
        : [],
    }),
    [activeLayers.ports, portData]
  );

  const chokepointsGeoJson = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features:
        activeLayers.chokepoints !== false
          ? MAJOR_CHOKEPOINTS.map((c) => ({
              type: 'Feature',
              properties: { id: c.id, name: c.name, region: c.region },
              geometry: { type: 'Point', coordinates: [c.lng, c.lat] },
            }))
          : [],
    }),
    [activeLayers.chokepoints]
  );

  const disruptionsGeoJson = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: activeLayers.disruptions
        ? disruptionNodes.map((d) => ({
            type: 'Feature',
            properties: {
              id: d.id,
              shipmentId: d.shipmentId,
              severity: d.severity,
              label: d.label,
            },
            geometry: { type: 'Point', coordinates: [d.lng, d.lat] },
          }))
        : [],
    }),
    [activeLayers.disruptions, disruptionNodes]
  );

  const terminatorGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!activeLayers.day_night) return emptyFeatureCollection();
    return { type: 'FeatureCollection', features: [computeSolarTerminator(new Date())] };
  }, [activeLayers.day_night]);

  // Keep latest GeoJSON collections in a ref so style.load flushes them immediately
  // without waiting for MapLibre's isStyleLoaded() (which returns false during tile fetches).
  const latestDataRef = useRef({
    terminator: terminatorGeoJson,
    completed: routeCollections.completed,
    remaining: routeCollections.remaining,
    chokepoints: chokepointsGeoJson,
    ports: portsGeoJson,
    disruptions: disruptionsGeoJson,
    assets: assetsGeoJson,
  });

  useEffect(() => {
    latestDataRef.current = {
      terminator: terminatorGeoJson,
      completed: routeCollections.completed,
      remaining: routeCollections.remaining,
      chokepoints: chokepointsGeoJson,
      ports: portsGeoJson,
      disruptions: disruptionsGeoJson,
      assets: assetsGeoJson,
    };
  }, [
    terminatorGeoJson,
    routeCollections,
    chokepointsGeoJson,
    portsGeoJson,
    disruptionsGeoJson,
    assetsGeoJson,
  ]);

  // Fit bounds helper for visible routes/assets (works in both WebGL2 and SVG fallback)
  const fitVisibleBounds = useCallback(
    (routes = visibleRoutes, assets = visibleAssets, mode: TransportModeFilter = modeFilter) => {
      const pts: [number, number][] = [];
      for (const a of assets) pts.push([a.lng, a.lat]);
      for (const r of routes) {
        for (const seg of r.segments) {
          for (let i = 0; i < seg.length; i += Math.max(1, Math.floor(seg.length / 8))) {
            pts.push(seg[i]);
          }
          pts.push(seg[seg.length - 1]);
        }
      }
      const bounds = computeGeoBounds(pts, 3.0);
      const map = mapRef.current;
      if (!map) {
        if (!bounds) {
          fallbackFlyToRef.current?.(GLOBAL_CAMERA.center[0], GLOBAL_CAMERA.center[1], GLOBAL_CAMERA.zoom);
        } else {
          const [[w, s], [e, n]] = bounds;
          const centerLng = (w + e) / 2;
          const centerLat = (s + n) / 2;
          const span = Math.max(e - w, (n - s) * 1.8, 12);
          const approxZoom = Math.max(1.35, Math.min(7.5, Math.log2(320 / span) + 1.1));
          fallbackFlyToRef.current?.(centerLng, centerLat, approxZoom);
        }
        return;
      }
      if (!bounds) {
        map.flyTo({
          center: GLOBAL_CAMERA.center,
          zoom: GLOBAL_CAMERA.zoom,
          pitch: projectionRef.current === 'globe' ? GLOBAL_CAMERA.globePitch : GLOBAL_CAMERA.flatPitch,
          duration: reducedMotion ? 0 : 750,
        });
        return;
      }
      map.fitBounds(bounds, {
        padding: { top: 68, bottom: 72, left: 64, right: 204 },
        maxZoom: mode === 'AIR' ? 4.4 : 6.2,
        duration: reducedMotion ? 0 : 750,
      });
    },
    [visibleRoutes, visibleAssets, modeFilter, reducedMotion]
  );

  // Initialize single persistent MapLibre GL v6 instance
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    let disposed = false;
    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container,
        style: MAP_STYLE_URLS[themeRef.current],
        center: GLOBAL_CAMERA.center,
        zoom: GLOBAL_CAMERA.zoom,
        minZoom: 1.0,
        maxZoom: 16,
        pitch: projectionRef.current === 'globe' ? GLOBAL_CAMERA.globePitch : GLOBAL_CAMERA.flatPitch,
        renderWorldCopies: false,
        attributionControl: false,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to initialize WebGL map.';
      console.warn('[GlobeMap] WebGL initialization failed, using 2D SVG fallback:', msg);
      queueMicrotask(() => {
        if (!disposed) setWebglError(msg);
      });
      return () => {
        disposed = true;
      };
    }

    mapRef.current = map;
    currentStyleThemeRef.current = themeRef.current;

    let styleLoadToken = 0;
    const hydrateStyle = () => {
      if (disposed || mapRef.current !== map) return;
      styleReadyRef.current = true;
      spritesReadyRef.current = false;
      const myToken = ++styleLoadToken;
      const activeTheme = themeRef.current;
      const activeProj = projectionRef.current;
      try {
        if (activeProj === 'mercator') {
          map.jumpTo({ pitch: GLOBAL_CAMERA.flatPitch, bearing: 0 });
          map.setMaxPitch(0);
        }
        map.setProjection({ type: activeProj === 'globe' ? 'globe' : 'mercator' });
        if (activeProj === 'globe') {
          map.setMaxPitch(60);
        }
        appliedProjectionRef.current = activeProj;
      } catch {
        // Ignore if style lacks projection support
      }
      try {
        map.setSky(buildSkyConfig(activeTheme, activeProj));
        appliedSkyThemeRef.current = activeTheme;
      } catch {
        // Ignore sky errors on legacy styles
      }
      ensureOperationalLayers(map, activeTheme);

      // Flush non-sprite datasets immediately on style.load (critical for Night mode & initial paint)
      const d = latestDataRef.current;
      setSourceData(map, SRC.terminator, d.terminator);
      setSourceData(map, SRC.routesCompleted, d.completed);
      setSourceData(map, SRC.routesRemaining, d.remaining);
      setSourceData(map, SRC.disruptions, d.disruptions);

      const showLabels = activeLayersRef.current.labels !== false;
      syncBasemapSymbolVisibility(map, showLabels);
      const labelVis = showLabels ? 'visible' : 'none';
      for (const lid of [LYR.portsLabel, LYR.chokepointsSymbol]) {
        if (map.getLayer(lid)) map.setLayoutProperty(lid, 'visibility', labelVis);
      }

      void registerFreightImages(
        map,
        activeTheme,
        () => myToken === styleLoadToken && mapRef.current === map
      ).then(() => {
        if (myToken === styleLoadToken && mapRef.current === map) {
          spritesReadyRef.current = true;
          const latest = latestDataRef.current;
          if (map.getLayer(LYR.routesArrows)) {
            map.setLayoutProperty(LYR.routesArrows, 'visibility', 'visible');
          }
          setSourceData(map, SRC.chokepoints, latest.chokepoints);
          setSourceData(map, SRC.ports, latest.ports);
          setSourceData(map, SRC.assets, latest.assets);
          setStyleVersion((v) => v + 1);
        }
      });
      setStyleVersion((v) => v + 1);
    };

    map.on('style.load', hydrateStyle);

    map.on('error', (evt) => {
      if (disposed) return;
      const msg = String(evt?.error?.message ?? '');
      if (msg.toLowerCase().includes('webgl')) {
        console.warn('[GlobeMap] WebGL error, using 2D SVG fallback:', msg);
        setWebglError(msg);
        return;
      }
      if (
        !fallbackUsedRef.current &&
        (msg.toLowerCase().includes('fetch') || msg.toLowerCase().includes('style')) &&
        !styleReadyRef.current
      ) {
        fallbackUsedRef.current = true;
        styleReadyRef.current = false;
        map.setStyle(buildOfflineFallbackStyle(themeRef.current));
      }
    });

    const canvas = map.getCanvas();
    const handleContextLost = (e: Event) => {
      if (disposed) return;
      e.preventDefault();
      console.warn('[GlobeMap] WebGL2 context lost, using 2D SVG fallback.');
      setWebglError('WebGL2 context lost — switched to 2D SVG map.');
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);

    map.on('mousemove', (e) => {
      if (hoverCoordTimerRef.current) return;
      hoverCoordTimerRef.current = setTimeout(() => {
        hoverCoordTimerRef.current = null;
        onMouseCoordsRef.current?.({ lat: e.lngLat.lat, lng: e.lngLat.lng });
      }, 60);
    });

    map.on('moveend', () => {
      const c = map.getCenter();
      onViewStateChangeRef.current?.({
        zoom: map.getZoom(),
        latitude: c.lat,
      });
      onMouseCoordsRef.current?.({ lat: c.lat, lng: c.lng });
    });

    const handleLayerMove = (e: MapLayerMouseEvent) => {
      const feat = e.features?.[0];
      if (!feat) {
        setHoverTip(null);
        map.getCanvas().style.cursor = '';
        return;
      }
      const p = (feat.properties ?? {}) as Record<string, unknown>;
      const layerId = feat.layer.id;
      map.getCanvas().style.cursor = 'pointer';

      const maxX = (containerRef.current?.clientWidth ?? 600) - 240;
      if (layerId === LYR.clustersCircle) {
        const count = Number(p.point_count ?? 0);
        const alertCount = Number(p.alertCount ?? 0);
        setHoverTip({
          x: e.point.x,
          y: e.point.y,
          maxX,
          title: `${count} freight assets`,
          lane: 'Click to zoom in & expand',
          meta: alertCount > 0 ? `${alertCount} with active alerts` : 'All nominal',
          accent: alertCount > 0 ? (themeRef.current === 'night' ? '#E54D62' : '#B63245') : undefined,
        });
      } else if (layerId === LYR.assetsIcon) {
        const mode = normalizeMode(String(p.mode ?? 'SEA'));
        const disrupted = Boolean(p.disrupted);
        const speed = p.speedKnots != null && p.speedKnots !== '' ? `${Number(p.speedKnots).toFixed(1)} kn` : undefined;
        setHoverTip({
          x: e.point.x,
          y: e.point.y,
          maxX,
          title: String(p.label ?? 'Freight asset'),
          lane: String(p.lane ?? ''),
          badge: String(p.provenance ?? 'REAL'),
          meta: [MODE_DISPLAY_META[mode].label, disrupted ? 'Alerted' : 'On-time', speed]
            .filter(Boolean)
            .join(' · '),
          accent: getTrajectoryHex(mode, themeRef.current, disrupted),
        });
      } else if (layerId === LYR.disruptionsCore || layerId === LYR.disruptionsOuter) {
        setHoverTip({
          x: e.point.x,
          y: e.point.y,
          maxX,
          title: String(p.label ?? 'Active alert'),
          lane: `Shipment ${shortRef(String(p.shipmentId ?? ''))}`,
          meta: `${String(p.severity ?? 'HIGH')} · Click to inspect`,
          accent: themeRef.current === 'night' ? '#E54D62' : '#B63245',
        });
      } else if (layerId === LYR.portsDot) {
        const isWh = p.kind === 'warehouse';
        const cong = Number(p.congestion ?? 0);
        const typeDesc = String(p.typeDescription ?? '').trim();
        const whStatus = isIcdFacility(String(p.facilityType ?? '')) ? 'icd' : 'depot';
        const portStatus = cong >= 1.4 ? 'congested' : p.isActive ? 'active' : 'normal';
        setHoverTip({
          x: e.point.x,
          y: e.point.y,
          maxX,
          title: String(p.name ?? p.locode ?? (isWh ? 'Warehouse' : 'Port')),
          lane: isWh ? typeDesc || 'Inland warehouse / depot' : String(p.locode ?? ''),
          meta: isWh
            ? String(p.locode ?? '') || 'Operational'
            : cong > 0
              ? `Congestion index ${cong.toFixed(2)}`
              : p.isActive
                ? 'Active corridor hub'
                : 'Monitored port',
          accent: isWh
            ? resolveWarehousePalette(themeRef.current, whStatus).accent
            : resolvePortPalette(themeRef.current, portStatus).accent,
        });
      } else if (layerId === LYR.chokepointsDot) {
        setHoverTip({
          x: e.point.x,
          y: e.point.y,
          maxX,
          title: String(p.name ?? 'Chokepoint'),
          lane: String(p.region ?? 'Maritime chokepoint'),
        });
      } else if (layerId === LYR.routesHit) {
        const mode = normalizeMode(String(p.mode ?? 'SEA'));
        const disrupted = Boolean(p.disrupted);
        setHoverTip({
          x: e.point.x,
          y: e.point.y,
          maxX,
          title: String(p.label ?? 'Corridor'),
          badge: String(p.provenance ?? 'DERIVED'),
          meta: `${MODE_DISPLAY_META[mode].label} corridor · ${disrupted ? 'Delayed / Alert' : 'Nominal'}`,
          accent: getTrajectoryHex(mode, themeRef.current, disrupted),
        });
      }
    };

    const handleLayerLeave = () => {
      setHoverTip(null);
      map.getCanvas().style.cursor = '';
    };

    const handleLayerClick = (e: MapLayerMouseEvent) => {
      const feat = e.features?.[0];
      if (!feat) return;
      const p = (feat.properties ?? {}) as Record<string, unknown>;
      const layerId = feat.layer.id;

      if (layerId === LYR.clustersCircle) {
        const clusterId = Number(p.cluster_id);
        const src = map.getSource(SRC.assets) as GeoJSONSource | undefined;
        if (!src || !Number.isFinite(clusterId)) return;
        const coords =
          feat.geometry.type === 'Point' ? (feat.geometry.coordinates as [number, number]) : null;
        void src
          .getClusterExpansionZoom(clusterId)
          .then((zoom) => {
            if (coords) {
              map.easeTo({
                center: coords,
                zoom: Math.min(11, zoom + 0.6),
                duration: 500,
              });
            }
          })
          .catch(() => {});
        return;
      }

      if (layerId === LYR.assetsIcon || layerId === LYR.disruptionsCore || layerId === LYR.disruptionsOuter || layerId === LYR.routesHit) {
        const shipmentId = String(p.shipmentId ?? '');
        if (shipmentId) {
          setSelectedInfo(null);
          onEntityClickRef.current?.({
            type: layerId === LYR.assetsIcon ? 'asset' : layerId === LYR.routesHit ? 'route' : 'disruption',
            id: String(p.id ?? shipmentId),
            shipmentId,
            label: String(p.label ?? ''),
            mode: p.mode ? normalizeMode(String(p.mode)) : undefined,
          });
        }
        return;
      }

      if (layerId === LYR.portsDot) {
        const isWh = p.kind === 'warehouse';
        const cong = Number(p.congestion ?? 0);
        const typeDesc = String(p.typeDescription ?? '').trim();
        const whStatus = isIcdFacility(String(p.facilityType ?? '')) ? 'icd' : 'depot';
        const portStatus = cong >= 1.4 ? 'congested' : p.isActive ? 'active' : 'normal';
        setSelectedInfo({
          kind: isWh
            ? whStatus === 'icd'
              ? 'Intermodal Rail Depot'
              : 'Warehouse / Hub'
            : 'Port Hub',
          title: String(p.name ?? p.locode ?? (isWh ? 'Warehouse' : 'Port')),
          subtitle: isWh ? typeDesc || String(p.locode ?? '') : String(p.locode ?? ''),
          accent: isWh
            ? resolveWarehousePalette(themeRef.current, whStatus).accent
            : resolvePortPalette(themeRef.current, portStatus).accent,
          details: isWh
            ? [
                ...(p.locode ? [{ label: 'Code', value: String(p.locode) }] : []),
                { label: 'Status', value: 'Operational' },
              ]
            : [
                ...(cong > 0 ? [{ label: 'Congestion', value: `${cong.toFixed(2)}× baseline` }] : []),
                { label: 'Status', value: p.isActive ? 'Active corridor hub' : 'Monitored' },
              ],
        });
        return;
      }

      if (layerId === LYR.chokepointsDot) {
        setSelectedInfo({
          kind: 'Maritime Chokepoint',
          title: String(p.name ?? 'Chokepoint'),
          subtitle: String(p.region ?? ''),
          accent: themeRef.current === 'night' ? '#D4A032' : '#A7531B',
          details: [{ label: 'Watchlist', value: 'Strategic trade bottleneck' }],
        });
      }
    };

    for (const lid of INTERACTIVE_LAYERS) {
      map.on('mousemove', lid, handleLayerMove);
      map.on('mouseleave', lid, handleLayerLeave);
      map.on('click', lid, handleLayerClick);
    }

    return () => {
      disposed = true;
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      styleReadyRef.current = false;
      spritesReadyRef.current = false;
      appliedProjectionRef.current = null;
      appliedSkyThemeRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Swap basemap style cleanly on Light ↔ Night toggle
  useEffect(() => {
    const map = mapRef.current;
    if (!map || currentStyleThemeRef.current === theme) return;
    currentStyleThemeRef.current = theme;
    fallbackUsedRef.current = false;
    styleReadyRef.current = false;
    spritesReadyRef.current = false;
    appliedProjectionRef.current = null;
    appliedSkyThemeRef.current = null;
    map.setStyle(MAP_STYLE_URLS[theme]);
  }, [theme]);

  // Crisp, deterministic 3D Globe ↔ 2D Flat Mercator toggle (no duplicate reloads on styleVersion ticks)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    if (appliedProjectionRef.current === projection && appliedSkyThemeRef.current === theme) {
      return;
    }
    try {
      map.stop();
      if (projection === 'mercator') {
        map.jumpTo({ pitch: GLOBAL_CAMERA.flatPitch, bearing: 0 });
        map.setMaxPitch(0);
      }
      map.setProjection({ type: projection === 'globe' ? 'globe' : 'mercator' });
      map.setSky(buildSkyConfig(theme, projection));
      if (projection === 'globe') {
        map.setMaxPitch(60);
        map.easeTo({
          pitch: GLOBAL_CAMERA.globePitch,
          duration: reducedMotion ? 0 : 380,
        });
      }
      appliedProjectionRef.current = projection;
      appliedSkyThemeRef.current = theme;
    } catch {
      // Defensive guard if style isn't ready
    }
  }, [projection, theme, reducedMotion]);

  // Subtle breathing opacity pulse on active disruption rings (respects prefers-reduced-motion)
  useEffect(() => {
    if (reducedMotion || !activeLayers.disruptions || disruptionNodes.length === 0) return;
    let phase = 0;
    const iv = setInterval(() => {
      const map = mapRef.current;
      if (!map || !styleReadyRef.current || !map.getLayer(LYR.disruptionsOuter)) return;
      phase += 0.28;
      const op = 0.16 + (Math.sin(phase) * 0.5 + 0.5) * 0.14;
      try {
        map.setPaintProperty(LYR.disruptionsOuter, 'circle-opacity', op);
      } catch {
        // Ignore transient style swaps
      }
    }, 140);
    return () => clearInterval(iv);
  }, [reducedMotion, activeLayers.disruptions, disruptionNodes.length, styleVersion]);

  // Push live GeoJSON data into MapLibre sources whenever state or style updates
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    ensureOperationalLayers(map, theme);
    setSourceData(map, SRC.terminator, terminatorGeoJson);
    setSourceData(map, SRC.routesCompleted, routeCollections.completed);
    setSourceData(map, SRC.routesRemaining, routeCollections.remaining);
    setSourceData(map, SRC.disruptions, disruptionsGeoJson);
    if (spritesReadyRef.current) {
      if (map.getLayer(LYR.routesArrows)) {
        map.setLayoutProperty(LYR.routesArrows, 'visibility', 'visible');
      }
      setSourceData(map, SRC.chokepoints, chokepointsGeoJson);
      setSourceData(map, SRC.ports, portsGeoJson);
      setSourceData(map, SRC.assets, assetsGeoJson);
    }
    syncBasemapSymbolVisibility(map, activeLayers.labels !== false);

    // Toggle custom label layers too
    const labelVis = activeLayers.labels !== false ? 'visible' : 'none';
    for (const lid of [LYR.portsLabel, LYR.chokepointsSymbol]) {
      if (map.getLayer(lid)) {
        map.setLayoutProperty(lid, 'visibility', labelVis);
      }
    }
  }, [
    styleVersion,
    theme,
    terminatorGeoJson,
    routeCollections,
    chokepointsGeoJson,
    portsGeoJson,
    disruptionsGeoJson,
    assetsGeoJson,
    activeLayers.labels,
  ]);

  // Smart auto-fit camera when user selects a mode filter (e.g. Road / Rail / Air / Sea)
  useEffect(() => {
    if (prevModeFilterRef.current === modeFilter) return;
    prevModeFilterRef.current = modeFilter;
    if (modeFilter === 'ALL') {
      mapRef.current?.flyTo({
        center: GLOBAL_CAMERA.center,
        zoom: GLOBAL_CAMERA.zoom,
        pitch: projectionRef.current === 'globe' ? GLOBAL_CAMERA.globePitch : GLOBAL_CAMERA.flatPitch,
        duration: reducedMotion ? 0 : 750,
      });
    } else {
      fitVisibleBounds(visibleRoutes, visibleAssets, modeFilter);
    }
  }, [modeFilter, visibleRoutes, visibleAssets, fitVisibleBounds, reducedMotion]);

  // External flyToLocation (Reset, SearchBar, keyboard R)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyToLocation) return;
    map.flyTo({
      center: [flyToLocation.lng, flyToLocation.lat],
      zoom: flyToLocation.zoom ?? 4.5,
      pitch: projectionRef.current === 'globe' ? GLOBAL_CAMERA.globePitch : GLOBAL_CAMERA.flatPitch,
      duration: reducedMotion ? 0 : 850,
    });
  }, [flyToLocation, reducedMotion]);

  // Fly directly to an alert/shipment when requested by AlertCenter or Pending Decision
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget?.shipmentId) return;
    const asset = allAssets.find((a) => a.shipmentId === focusTarget.shipmentId);
    const rt = routeLookup.byShipment.get(focusTarget.shipmentId);
    const target: [number, number] | null = asset
      ? [asset.lng, asset.lat]
      : rt
        ? routeMidpoint(rt.segments)
        : null;
    if (target) {
      map.flyTo({
        center: target,
        zoom: Math.max(map.getZoom(), 5.0),
        duration: reducedMotion ? 0 : 850,
      });
    }
  }, [focusTarget, allAssets, routeLookup, reducedMotion]);

  const applyZoom = (delta: number) => {
    if (webglError) {
      setFallbackZoomOverride({ delta, ts: Date.now() });
      return;
    }
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({
      zoom: Math.max(1.0, Math.min(16, map.getZoom() + delta)),
      duration: reducedMotion ? 0 : 220,
    });
  };

  const night = theme === 'night';
  const crimsonHex = night ? '#E54D62' : '#B63245';

  return (
    <div
      className="relative w-full h-full rounded-[10px] border overflow-hidden select-none"
      style={{
        borderColor: 'var(--border)',
        backgroundColor: night ? '#090F22' : '#DDE7F1',
        boxShadow: 'var(--shadow-editorial)',
      }}
    >
      {webglError ? (
        <FallbackWorldMap
          theme={theme}
          routes={fallbackRoutes}
          assets={visibleAssets}
          ports={portData}
          disruptions={disruptionNodes}
          showPorts={Boolean(activeLayers.ports)}
          showDisruptions={Boolean(activeLayers.disruptions)}
          showChokepoints={activeLayers.chokepoints !== false}
          showLabels={activeLayers.labels !== false}
          selectedShipmentId={selectedShipmentId}
          flyToLocation={flyToLocation}
          focusTarget={focusTarget}
          zoomOverride={fallbackZoomOverride}
          onResetRef={(fn) => {
            fallbackResetRef.current = fn;
          }}
          onFlyToRef={(fn) => {
            fallbackFlyToRef.current = fn;
          }}
          onMouseCoords={onMouseCoords}
          onSelectShipment={(shipmentId, label, mode) => {
            setSelectedInfo(null);
            onEntityClickRef.current?.({
              type: 'asset',
              id: shipmentId,
              shipmentId,
              label,
              mode,
            });
          }}
        />
      ) : (
        <div ref={containerRef} className="w-full h-full" aria-label="Control Tower Freight Map" />
      )}

      {/* Right-Edge Overlay Column: Legend + Zoom/Fit Controls (never overlap at any height) */}
      <div className="absolute top-3 bottom-[54px] right-3 z-20 flex flex-col items-end justify-between gap-1.5 pointer-events-none">
        {/* Top-Right Operational Legend (Clickable Modes + Live Counts + Status Key) */}
        <aside
          aria-label="Map legend"
          className="pointer-events-auto flex flex-col min-h-0 max-h-full overflow-hidden rounded-[8px] border backdrop-blur-md transition-all w-[166px]"
          style={{
            backgroundColor: 'var(--surface-glass)',
            borderColor: 'var(--border)',
            boxShadow: 'var(--shadow-editorial)',
          }}
        >
          <button
            type="button"
            onClick={() => setLegendExpanded((v) => !v)}
            className="shrink-0 w-full flex items-center justify-between px-2.5 py-1 font-ui text-[11px] font-semibold leading-4 cursor-pointer"
            style={{ color: 'var(--ink-loud)' }}
          >
            <span>Legend</span>
            {legendExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {legendExpanded && (
            <div
              className="min-h-0 overflow-y-auto px-2 pb-1.5 pt-1 border-t flex flex-col gap-0.5"
              style={{ borderColor: 'var(--border)' }}
            >
              {ALL_MODES.map((m) => {
                const color = getTrajectoryHex(m, theme, false);
                const isSelected = modeFilter === m;
                const isLayerHidden = m === 'AIR' && !activeLayers.flights && modeFilter === 'ALL';
                const info = modeCounts[m];
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onModeFilterChange?.(isSelected ? 'ALL' : m)}
                    aria-pressed={isSelected}
                    title={isLayerHidden ? 'Air layer hidden in All view — click to focus Air routes' : `Filter ${MODE_DISPLAY_META[m].label} freight`}
                    className={`w-full flex items-center justify-between gap-1.5 px-1.5 py-0.5 rounded-[5px] text-left transition-colors cursor-pointer hover:bg-[var(--bg-subtle)] ${isLayerHidden ? 'opacity-55' : ''}`}
                    style={{
                      backgroundColor: isSelected
                        ? `color-mix(in srgb, ${color} 14%, transparent)`
                        : 'transparent',
                    }}
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/icons/freight/${m.toLowerCase()}.svg`}
                        alt=""
                        width={16}
                        height={16}
                        className="w-4 h-4 shrink-0 object-contain"
                      />
                      <span
                        className="font-ui text-[10.5px] font-medium leading-[15px] truncate"
                        style={{ color: isSelected ? 'var(--ink-loud)' : 'var(--ink-body)' }}
                      >
                        {MODE_DISPLAY_META[m].label}
                        {isLayerHidden ? ' (off)' : ''}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] leading-[15px] tabular-nums shrink-0">
                      {info.alerts > 0 && (
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: crimsonHex }}
                          title={`${info.alerts} alerted`}
                        />
                      )}
                      <span style={{ color: 'var(--ink-muted)' }}>{info.total}</span>
                    </span>
                  </button>
                );
              })}

              <div
                className="mt-0.5 pt-1 border-t flex flex-col gap-0.5 px-1.5 font-ui text-[10px] leading-[13px]"
                style={{ borderColor: 'var(--border)', color: 'var(--ink-muted)' }}
              >
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: night ? '#2BA88A' : '#0F6B5B' }}
                  />
                  <span>On-time / nominal</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: crimsonHex }}
                  />
                  <span>Delayed / alert</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex items-center w-3.5 shrink-0">
                    <span
                      className="w-1.5 h-[2px] opacity-40"
                      style={{ backgroundColor: night ? '#509CFF' : '#2E6B9E' }}
                    />
                    <span
                      className="w-2 h-[2px]"
                      style={{ backgroundColor: night ? '#509CFF' : '#2E6B9E' }}
                    />
                  </span>
                  <span>Done / remaining</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <svg width="12" height="12" viewBox="0 0 48 48" className="shrink-0" aria-hidden="true">
                    <circle cx="24" cy="24" r="18.5" fill={night ? '#0E1C36' : '#FFFFFF'} stroke={night ? '#509CFF' : '#2E6B9E'} strokeWidth="3" />
                    <circle cx="24" cy="14.5" r="2.7" fill="none" stroke={night ? '#8CC0FF' : '#1E4F7A'} strokeWidth="2.8" />
                    <line x1="24" y1="17.2" x2="24" y2="33.5" stroke={night ? '#8CC0FF' : '#1E4F7A'} strokeWidth="3" strokeLinecap="round" />
                    <path d="M14.5 26.8c0 5.4 4.2 8.2 9.5 8.2s9.5-2.8 9.5-8.2" fill="none" stroke={night ? '#8CC0FF' : '#1E4F7A'} strokeWidth="3" strokeLinecap="round" />
                  </svg>
                  <span>Maritime port</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <svg width="12" height="12" viewBox="0 0 48 48" className="shrink-0" aria-hidden="true">
                    <rect x="6" y="6" width="36" height="36" rx="8.5" fill={night ? '#19162D' : '#F8F6FC'} stroke={night ? '#9B8EE0' : '#5F509D'} strokeWidth="3" />
                    <path d="M13 22.8L24 14l11 8.8v10.7a1.5 1.5 0 0 1-1.5 1.5h-19A1.5 1.5 0 0 1 13 33.5Z" fill="none" stroke={night ? '#BFB4F0' : '#4E4086'} strokeWidth="2.8" strokeLinejoin="round" />
                  </svg>
                  <span>Warehouse / depot</span>
                </div>
              </div>

              <div
                className="mt-0.5 pt-1 border-t px-0.5 flex flex-wrap gap-1"
                style={{ borderColor: 'var(--border)' }}
              >
                {REGION_PRESETS.map((reg) => (
                  <button
                    key={reg.id}
                    type="button"
                    onClick={() => {
                      if (webglError) {
                        fallbackFlyToRef.current?.(reg.center[0], reg.center[1], reg.zoom);
                        return;
                      }
                      mapRef.current?.flyTo({
                        center: reg.center,
                        zoom: reg.zoom,
                        pitch:
                          projectionRef.current === 'globe'
                            ? GLOBAL_CAMERA.globePitch
                            : GLOBAL_CAMERA.flatPitch,
                        duration: reducedMotion ? 0 : 750,
                      });
                    }}
                    className="px-1.5 py-0.5 rounded-[4px] border font-ui text-[9.5px] font-medium leading-[12px] cursor-pointer transition-colors hover:bg-[var(--bg-subtle)]"
                    style={{
                      borderColor: 'var(--border)',
                      color: 'var(--ink-body)',
                      backgroundColor: 'var(--surface-solid)',
                    }}
                  >
                    {reg.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* Compact Horizontal Zoom + Fit Controls (anchored neatly above bottom-right Reset button) */}
        <div className="shrink-0 pointer-events-auto flex flex-row items-center gap-1">
          <button
            type="button"
            onClick={() => applyZoom(1.0)}
            aria-label="Zoom in"
            title="Zoom in"
            className="w-7 h-7 inline-flex items-center justify-center rounded-[6px] border cursor-pointer transition-colors hover:bg-[var(--surface-solid)]"
            style={{
              backgroundColor: 'var(--surface-glass)',
              borderColor: 'var(--border)',
              color: 'var(--ink-loud)',
              backdropFilter: 'blur(8px)',
            }}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => applyZoom(-1.0)}
            aria-label="Zoom out"
            title="Zoom out"
            className="w-7 h-7 inline-flex items-center justify-center rounded-[6px] border cursor-pointer transition-colors hover:bg-[var(--surface-solid)]"
            style={{
              backgroundColor: 'var(--surface-glass)',
              borderColor: 'var(--border)',
              color: 'var(--ink-loud)',
              backdropFilter: 'blur(8px)',
            }}
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => fitVisibleBounds(visibleRoutes, visibleAssets, modeFilter)}
            aria-label="Fit visible fleet"
            title="Fit visible corridors & assets"
            className="w-7 h-7 inline-flex items-center justify-center rounded-[6px] border cursor-pointer transition-colors hover:bg-[var(--surface-solid)]"
            style={{
              backgroundColor: 'var(--surface-glass)',
              borderColor: 'var(--border)',
              color: 'var(--ink-loud)',
              backdropFilter: 'blur(8px)',
            }}
          >
            <Maximize2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Unobtrusive Basemap Attribution */}
      <div
        className="absolute bottom-12 left-3 z-10 px-1.5 py-0.5 rounded-[4px] font-ui text-[9px] pointer-events-none hidden sm:block"
        style={{
          backgroundColor: night ? 'rgba(9,15,34,0.6)' : 'rgba(255,253,248,0.72)',
          color: 'var(--ink-muted)',
        }}
      >
        {webglError ? '© Natural Earth · 2D SVG Fallback' : '© OpenFreeMap · © OpenMapTiles · © OSM'}
      </div>

      {/* Selected Port / Chokepoint Card */}
      {selectedInfo && (
        <div
          className="absolute bottom-20 left-3 z-30 w-60 rounded-[8px] border p-3 backdrop-blur-md"
          style={{
            backgroundColor: 'var(--surface-solid)',
            borderColor: 'var(--border-strong)',
            boxShadow: 'var(--shadow-editorial)',
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-ui text-[10px] font-semibold" style={{ color: selectedInfo.accent ?? 'var(--ink-muted)' }}>
                {selectedInfo.kind}
              </div>
              <div className="font-display text-[13px] font-semibold truncate" style={{ color: 'var(--ink-loud)' }}>
                {selectedInfo.title}
              </div>
              {selectedInfo.subtitle && (
                <div className="font-mono text-[10px]" style={{ color: 'var(--ink-muted)' }}>
                  {selectedInfo.subtitle}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSelectedInfo(null)}
              aria-label="Close detail card"
              className="p-0.5 rounded hover:bg-[var(--bg-subtle)] cursor-pointer"
              style={{ color: 'var(--ink-muted)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {selectedInfo.details.length > 0 && (
            <div className="mt-2 pt-2 border-t space-y-1" style={{ borderColor: 'var(--border)' }}>
              {selectedInfo.details.map((d) => (
                <div key={d.label} className="flex justify-between font-ui text-[11px]">
                  <span style={{ color: 'var(--ink-muted)' }}>{d.label}</span>
                  <span className="font-medium" style={{ color: 'var(--ink-loud)' }}>{d.value}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Editorial Hover Tooltip */}
      {hoverTip && (
        <div
          className="absolute z-30 pointer-events-none rounded-[6px] border px-2.5 py-1.5 backdrop-blur-md max-w-[230px]"
          style={{
            left: Math.min(hoverTip.x + 14, hoverTip.maxX),
            top: Math.max(12, hoverTip.y - 12),
            backgroundColor: 'var(--surface-solid)',
            borderColor: hoverTip.accent ?? 'var(--border-strong)',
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
            <span className="font-display text-[12px] font-semibold truncate" style={{ color: 'var(--ink-loud)' }}>
              {hoverTip.title}
            </span>
            {hoverTip.badge && (
              <span
                className="ml-auto font-mono text-[9px] px-1 py-0.5 rounded border shrink-0"
                style={{ borderColor: 'var(--border)', color: 'var(--ink-muted)' }}
              >
                {hoverTip.badge}
              </span>
            )}
          </div>
          {hoverTip.lane && (
            <div className="font-ui text-[10.5px] truncate mt-0.5" style={{ color: 'var(--ink-body)' }}>
              {hoverTip.lane}
            </div>
          )}
          {hoverTip.meta && (
            <div className="font-ui text-[10px] truncate mt-0.5" style={{ color: 'var(--ink-muted)' }}>
              {hoverTip.meta}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
