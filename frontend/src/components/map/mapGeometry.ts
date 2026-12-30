import type { SkySpecification } from 'maplibre-gl';
import type { MapProjection, ThemeMode } from '@/types/panels';
import { getTrajectoryHex } from './globeLighting';
import type { TransportModeKey } from './globeMath';

export const MAP_STYLE_URLS: Record<ThemeMode, string> = {
  light: 'https://tiles.openfreemap.org/styles/liberty',
  night: 'https://tiles.openfreemap.org/styles/dark',
};

export const REGION_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  center: [number, number];
  zoom: number;
}> = [
  { id: 'global', label: 'Global', center: [54, 20], zoom: 1.85 },
  { id: 'india', label: 'India', center: [78.2, 20.5], zoom: 4.5 },
  { id: 'europe', label: 'Europe', center: [7.5, 51.8], zoom: 5.0 },
  { id: 'americas', label: 'Americas', center: [-96, 37], zoom: 3.4 },
  { id: 'apac', label: 'APAC', center: [112, 16], zoom: 3.2 },
];

export const GLOBAL_CAMERA = {
  center: [54, 20] as [number, number],
  zoom: 1.85,
  globePitch: 16,
  flatPitch: 0,
};

export interface ChokepointSpec {
  id: string;
  name: string;
  lng: number;
  lat: number;
  region: string;
}

export const MAJOR_CHOKEPOINTS: readonly ChokepointSpec[] = [
  { id: 'suez', name: 'Suez Canal', lng: 32.35, lat: 30.58, region: 'Red Sea ↔ Mediterranean' },
  { id: 'hormuz', name: 'Strait of Hormuz', lng: 56.25, lat: 26.57, region: 'Persian Gulf' },
  { id: 'bab-el-mandeb', name: 'Bab el-Mandeb', lng: 43.33, lat: 12.58, region: 'Red Sea Entrance' },
  { id: 'malacca', name: 'Strait of Malacca', lng: 101.05, lat: 2.55, region: 'Indian ↔ Pacific Ocean' },
  { id: 'panama', name: 'Panama Canal', lng: -79.68, lat: 9.08, region: 'Atlantic ↔ Pacific' },
  { id: 'good-hope', name: 'Cape of Good Hope', lng: 18.47, lat: -34.36, region: 'Southern Africa' },
  { id: 'gibraltar', name: 'Strait of Gibraltar', lng: -5.6, lat: 35.97, region: 'Atlantic ↔ Mediterranean' },
  { id: 'dover', name: 'Dover Strait', lng: 1.48, lat: 51.03, region: 'English Channel' },
];

export const MODE_DISPLAY_META: Record<
  TransportModeKey,
  { label: string; shortLabel: string; assetWord: string }
> = {
  SEA: { label: 'Sea', shortLabel: 'SEA', assetWord: 'vessel' },
  AIR: { label: 'Air', shortLabel: 'AIR', assetWord: 'flight' },
  ROAD: { label: 'Road', shortLabel: 'ROAD', assetWord: 'truck' },
  RAIL: { label: 'Rail', shortLabel: 'RAIL', assetWord: 'train' },
};

export function getModeColor(mode: TransportModeKey, theme: ThemeMode, disrupted = false): string {
  return getTrajectoryHex(mode, theme, disrupted);
}

export function buildSkyConfig(theme: ThemeMode, projection: MapProjection): SkySpecification {
  if (projection === 'mercator') {
    // In MapLibre v6 fog shader: `if (fog_depth <= u_fog_ground_blend) discard;`
    // So 1.0 (not 0) discards ground fog completely during transitions — matching
    // MapLibre's own Sky.setSky(undefined) default.
    return {
      'sky-color': 'transparent',
      'sky-horizon-blend': 0,
      'horizon-color': 'transparent',
      'horizon-fog-blend': 1,
      'fog-color': 'transparent',
      'fog-ground-blend': 1,
      'atmosphere-blend': 0,
    };
  }
  if (theme === 'night') {
    return {
      'sky-color': '#090F22',
      'sky-horizon-blend': 0.55,
      'horizon-color': '#2B5CB5',
      'horizon-fog-blend': 0.65,
      'fog-color': '#0C142B',
      'fog-ground-blend': 0.85,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.92, 5, 0.6, 8, 0.12],
    };
  }
  return {
    'sky-color': '#DDE7F1',
    'sky-horizon-blend': 0.5,
    'horizon-color': '#F4F2EA',
    'horizon-fog-blend': 0.45,
    'fog-color': '#ECEBE3',
    'fog-ground-blend': 0.75,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.7, 5, 0.35, 8, 0.08],
  };
}

export function calculateBearingDeg(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number
): number {
  const toRad = Math.PI / 180;
  const dLng = (lng2 - lng1) * toRad;
  const rLat1 = lat1 * toRad;
  const rLat2 = lat2 * toRad;
  const y = Math.sin(dLng) * Math.cos(rLat2);
  const x = Math.cos(rLat1) * Math.sin(rLat2) - Math.sin(rLat1) * Math.cos(rLat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Splits a single polyline into sub-segments wherever consecutive longitudes jump > 180°,
 * interpolating the exact crossing latitude at +180° / -180° so MapLibre never draws
 * horizontal wraparound streaks across the map or globe.
 */
export function splitAntimeridianSegments(coords: [number, number][]): [number, number][][] {
  if (!coords || coords.length < 2) return [];
  const segments: [number, number][][] = [];
  let current: [number, number][] = [[coords[0][0], coords[0][1]]];

  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const next = coords[i];
    if (!Number.isFinite(next[0]) || !Number.isFinite(next[1])) continue;
    const dLng = next[0] - prev[0];

    if (Math.abs(dLng) > 180) {
      // Going East across 180 -> -180 (dLng < -180) or West across -180 -> 180 (dLng > 180)
      const crossingEast = dLng < 0;
      const adjNextLng = crossingEast ? next[0] + 360 : next[0] - 360;
      const edgeOut = crossingEast ? 180 : -180;
      const edgeIn = crossingEast ? -180 : 180;
      const denom = adjNextLng - prev[0];
      const t = Math.abs(denom) > 1e-9 ? Math.max(0, Math.min(1, (edgeOut - prev[0]) / denom)) : 0.5;
      const crossLat = prev[1] + t * (next[1] - prev[1]);

      current.push([edgeOut, crossLat]);
      if (current.length >= 2) segments.push(current);
      current = [
        [edgeIn, crossLat],
        [next[0], next[1]],
      ];
    } else {
      current.push([next[0], next[1]]);
    }
  }

  if (current.length >= 2) segments.push(current);
  return segments;
}

export function simplifyPolyline(coords: [number, number][], maxPoints = 320): [number, number][] {
  if (coords.length <= maxPoints) return coords;
  const out: [number, number][] = [coords[0]];
  const step = (coords.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i++) {
    out.push(coords[Math.round(i * step)]);
  }
  out.push(coords[coords.length - 1]);
  return out;
}

/**
 * Extracts antimeridian-safe coordinate segments from LineString or MultiLineString GeoJSON.
 * Never flattens MultiLineString sub-lines into a single connected array.
 */
export function extractRouteSegments(
  geom: GeoJSON.Geometry | null | undefined,
  maxPointsPerSeg = 360
): [number, number][][] {
  if (!geom) return [];
  const rawParts: [number, number][][] = [];

  if (geom.type === 'LineString') {
    const clean = (geom.coordinates as [number, number][]).filter(
      (c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1])
    );
    if (clean.length >= 2) rawParts.push(clean);
  } else if (geom.type === 'MultiLineString') {
    for (const part of geom.coordinates) {
      const clean = part.filter(
        (c): c is [number, number] =>
          Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1])
      );
      if (clean.length >= 2) rawParts.push(clean);
    }
  }

  const out: [number, number][][] = [];
  for (const part of rawParts) {
    const simplified = simplifyPolyline(part, maxPointsPerSeg);
    for (const seg of splitAntimeridianSegments(simplified)) {
      if (seg.length >= 2) out.push(seg);
    }
  }
  return out;
}

/**
 * Generates an antimeridian-safe spherical great-circle arc between two [lng, lat] points.
 */
export function buildGreatCircleSegments(
  src: [number, number],
  dst: [number, number],
  steps = 48
): [number, number][][] {
  const toRad = Math.PI / 180;
  const toDeg = 180 / Math.PI;

  const lon1 = src[0] * toRad;
  const lat1 = src[1] * toRad;
  const lon2 = dst[0] * toRad;
  const lat2 = dst[1] * toRad;

  const v1: [number, number, number] = [
    Math.cos(lat1) * Math.cos(lon1),
    Math.cos(lat1) * Math.sin(lon1),
    Math.sin(lat1),
  ];
  const v2: [number, number, number] = [
    Math.cos(lat2) * Math.cos(lon2),
    Math.cos(lat2) * Math.sin(lon2),
    Math.sin(lat2),
  ];

  const dot = Math.max(-1, Math.min(1, v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]));
  const omega = Math.acos(dot);
  if (omega < 1e-6) {
    return [[src, dst]];
  }

  const sinOmega = Math.sin(omega);
  const raw: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = Math.sin((1 - t) * omega) / sinOmega;
    const b = Math.sin(t * omega) / sinOmega;
    const x = a * v1[0] + b * v2[0];
    const y = a * v1[1] + b * v2[1];
    const z = a * v1[2] + b * v2[2];
    const lat = Math.atan2(z, Math.hypot(x, y)) * toDeg;
    const lng = Math.atan2(y, x) * toDeg;
    raw.push([lng, lat]);
  }
  return splitAntimeridianSegments(raw);
}

export interface RouteProjectionResult {
  lng: number;
  lat: number;
  heading: number;
  distSq: number;
  completed: [number, number][][];
  remaining: [number, number][][];
}

/**
 * Projects a live marker [lng, lat] onto the closest segment of a route and splits
 * the route cleanly into completed (behind marker) and remaining (ahead of marker) segments.
 */
export function projectAndSplitRoute(
  segments: [number, number][][],
  lng: number,
  lat: number
): RouteProjectionResult | null {
  if (!segments || segments.length === 0) return null;

  let bestDistSq = Infinity;
  let bestSegIdx = 0;
  let bestPtIdx = 0;
  let bestT = 0;
  let bestLng = lng;
  let bestLat = lat;
  let bestHeading = 0;

  for (let s = 0; s < segments.length; s++) {
    const seg = segments[s];
    for (let i = 0; i < seg.length - 1; i++) {
      const [x1, y1] = seg[i];
      const [x2, y2] = seg[i + 1];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq > 0 ? Math.max(0, Math.min(1, ((lng - x1) * dx + (lat - y1) * dy) / lenSq)) : 0;
      const qx = x1 + t * dx;
      const qy = y1 + t * dy;
      const dSq = (lng - qx) ** 2 + (lat - qy) ** 2;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestSegIdx = s;
        bestPtIdx = i;
        bestT = t;
        bestLng = qx;
        bestLat = qy;
        bestHeading = calculateBearingDeg(x1, y1, x2, y2);
      }
    }
  }

  const completed: [number, number][][] = [];
  const remaining: [number, number][][] = [];
  const splitPt: [number, number] = [bestLng, bestLat];

  for (let s = 0; s < segments.length; s++) {
    const seg = segments[s];
    if (s < bestSegIdx) {
      if (seg.length >= 2) completed.push(seg);
    } else if (s > bestSegIdx) {
      if (seg.length >= 2) remaining.push(seg);
    } else {
      const head = seg.slice(0, bestPtIdx + 1);
      if (bestT > 0.001 || head.length === 1) head.push(splitPt);
      if (head.length >= 2) completed.push(head);

      const tail = seg.slice(bestPtIdx + 1);
      if (bestT < 0.999 || tail.length === 0) tail.unshift(splitPt);
      if (tail.length >= 2) remaining.push(tail);
    }
  }

  return {
    lng: bestLng,
    lat: bestLat,
    heading: bestHeading,
    distSq: bestDistSq,
    completed,
    remaining,
  };
}

/**
 * Returns the midpoint [lng, lat] of a segmented route for locating alerts/disruptions.
 */
export function routeMidpoint(segments: [number, number][][]): [number, number] | null {
  if (!segments || segments.length === 0) return null;
  let totalLen = 0;
  const partLens: number[] = [];
  for (const seg of segments) {
    let segLen = 0;
    for (let i = 0; i < seg.length - 1; i++) {
      segLen += Math.hypot(seg[i + 1][0] - seg[i][0], seg[i + 1][1] - seg[i][1]);
    }
    partLens.push(segLen);
    totalLen += segLen;
  }
  if (totalLen <= 0) return segments[0][0] ?? null;

  let target = totalLen * 0.5;
  for (let s = 0; s < segments.length; s++) {
    const segLen = partLens[s];
    if (target <= segLen || s === segments.length - 1) {
      const seg = segments[s];
      for (let i = 0; i < seg.length - 1; i++) {
        const d = Math.hypot(seg[i + 1][0] - seg[i][0], seg[i + 1][1] - seg[i][1]);
        if (target <= d || i === seg.length - 2) {
          const f = d > 0 ? Math.max(0, Math.min(1, target / d)) : 0;
          return [
            seg[i][0] + f * (seg[i + 1][0] - seg[i][0]),
            seg[i][1] + f * (seg[i + 1][1] - seg[i][1]),
          ];
        }
        target -= d;
      }
      return seg[0] ?? null;
    }
    target -= segLen;
  }
  return segments[0][0] ?? null;
}

/**
 * Computes a padded bounding box [[west, south], [east, north]] for fitBounds.
 * Falls back safely for single points or empty arrays.
 */
export function computeGeoBounds(
  points: [number, number][],
  minSpanDeg = 2.5
): [[number, number], [number, number]] | null {
  const valid = points.filter(
    (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])
  );
  if (valid.length === 0) return null;

  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of valid) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }

  // Clamp latitude inside usable Mercator bounds.
  minLat = Math.max(-72, minLat);
  maxLat = Math.min(76, maxLat);

  // If longitude span is wildly wide (> 300°) due to Pacific crossing, center cleanly on standard view.
  if (maxLng - minLng > 300) {
    return null;
  }

  if (maxLng - minLng < minSpanDeg) {
    const pad = (minSpanDeg - (maxLng - minLng)) / 2;
    minLng = Math.max(-179, minLng - pad);
    maxLng = Math.min(179, maxLng + pad);
  }
  if (maxLat - minLat < minSpanDeg) {
    const pad = (minSpanDeg - (maxLat - minLat)) / 2;
    minLat = Math.max(-72, minLat - pad);
    maxLat = Math.min(76, maxLat + pad);
  }

  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}
