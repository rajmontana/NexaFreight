'use client';

import React, { useEffect, useRef } from 'react';
import { useTheme } from '@/store/useThemeStore';
import { useReducedMotionPref } from '@/hooks/useReducedMotionPref';

type Vec3 = [number, number, number];

interface VecRing {
  points: Vec3[];
}

type CorridorMode = 'SEA' | 'AIR' | 'RAIL' | 'ROAD';

interface CorridorDef {
  id: string;
  from: [number, number];
  to: [number, number];
  mode: CorridorMode;
  speed: number;
  offset: number;
  archHeight: number;
}

interface PortNode {
  code: string;
  coords: [number, number];
  showLabel?: boolean;
  labelOffset?: [number, number];
}

interface Star {
  nx: number;
  ny: number;
  size: number;
  alpha: number;
  phase: number;
}

const DEG2RAD = Math.PI / 180;

const PORTS: PortNode[] = [
  { code: 'INNSA', coords: [72.95, 18.95], showLabel: true, labelOffset: [9, 3] },
  { code: 'AEJEA', coords: [55.06, 25.01], showLabel: true, labelOffset: [-42, -6] },
  { code: 'NLRTM', coords: [4.48, 51.92], showLabel: true, labelOffset: [9, -4] },
  { code: 'SGSIN', coords: [103.85, 1.29], showLabel: true, labelOffset: [9, 4] },
  { code: 'CNSHA', coords: [121.47, 31.23], showLabel: true, labelOffset: [9, 2] },
  { code: 'USLAX', coords: [-118.24, 33.74], showLabel: true, labelOffset: [-42, 4] },
  // Secondary nodes (clean dots only, zero label clutter)
  { code: 'DEHAM', coords: [9.99, 53.55] },
  { code: 'JPTYO', coords: [139.77, 35.63] },
  { code: 'USNYC', coords: [-74.0, 40.71] },
  { code: 'ZADUR', coords: [31.03, -29.86] },
  { code: 'EGALY', coords: [29.9, 31.2] },
  { code: 'BRSSZ', coords: [-46.33, -23.96] },
  { code: 'AUSYD', coords: [151.21, -33.87] },
];

const CORRIDORS: CorridorDef[] = [
  { id: 'in-ae', from: [72.95, 18.95], to: [55.06, 25.01], mode: 'SEA', speed: 0.11, offset: 0.08, archHeight: 0.028 },
  { id: 'ae-nl', from: [55.06, 25.01], to: [4.48, 51.92], mode: 'AIR', speed: 0.14, offset: 0.34, archHeight: 0.085 },
  { id: 'sg-in', from: [103.85, 1.29], to: [72.95, 18.95], mode: 'SEA', speed: 0.1, offset: 0.56, archHeight: 0.032 },
  { id: 'cn-sg', from: [121.47, 31.23], to: [103.85, 1.29], mode: 'SEA', speed: 0.115, offset: 0.72, archHeight: 0.034 },
  { id: 'cn-la', from: [121.47, 31.23], to: [-118.24, 33.74], mode: 'AIR', speed: 0.135, offset: 0.21, archHeight: 0.11 },
  { id: 'ny-nl', from: [-74.0, 40.71], to: [4.48, 51.92], mode: 'AIR', speed: 0.13, offset: 0.62, archHeight: 0.095 },
  { id: 'in-de', from: [72.95, 18.95], to: [9.99, 53.55], mode: 'RAIL', speed: 0.095, offset: 0.84, archHeight: 0.05 },
  { id: 'sg-za', from: [103.85, 1.29], to: [31.03, -29.86], mode: 'SEA', speed: 0.085, offset: 0.41, archHeight: 0.038 },
  { id: 'za-nl', from: [31.03, -29.86], to: [4.48, 51.92], mode: 'SEA', speed: 0.08, offset: 0.16, archHeight: 0.042 },
  { id: 'jp-la', from: [139.77, 35.63], to: [-118.24, 33.74], mode: 'AIR', speed: 0.145, offset: 0.49, archHeight: 0.098 },
  { id: 'eg-in', from: [29.9, 31.2], to: [72.95, 18.95], mode: 'ROAD', speed: 0.105, offset: 0.91, archHeight: 0.036 },
  { id: 'br-nl', from: [-46.33, -23.96], to: [4.48, 51.92], mode: 'SEA', speed: 0.082, offset: 0.28, archHeight: 0.044 },
  { id: 'sg-au', from: [103.85, 1.29], to: [151.21, -33.87], mode: 'RAIL', speed: 0.1, offset: 0.67, archHeight: 0.042 },
];

// Lightweight instant fallback rings before /data/world-land-110m.geojson finishes loading
const FALLBACK_LAND_COORDS: [number, number][][] = [
  [
    [-168, 66], [-140, 70], [-95, 70], [-60, 52], [-67, 45], [-75, 35], [-81, 25],
    [-90, 29], [-97, 26], [-95, 18], [-83, 10], [-78, 8], [-87, 14], [-105, 20],
    [-117, 32], [-125, 48], [-152, 60], [-168, 66],
  ],
  [
    [-78, 9], [-62, 10], [-50, 1], [-35, -6], [-39, -18], [-48, -28], [-64, -42],
    [-69, -54], [-74, -46], [-72, -30], [-71, -18], [-81, -5], [-78, 9],
  ],
  [
    [-9, 37], [-9, 43], [-2, 44], [-5, 48], [2, 51], [8, 54], [5, 60], [18, 69],
    [30, 70], [42, 67], [55, 60], [44, 43], [29, 41], [23, 38], [15, 38], [10, 44],
    [3, 43], [-5, 36], [-9, 37],
  ],
  [
    [-17, 15], [-13, 28], [-6, 36], [10, 37], [32, 31], [43, 12], [51, 12],
    [40, -5], [35, -24], [20, -35], [14, -22], [9, 4], [2, 6], [-12, 6], [-17, 15],
  ],
  [
    [36, 36], [52, 39], [60, 56], [85, 73], [135, 70], [170, 65], [158, 52],
    [140, 44], [128, 35], [122, 31], [114, 22], [108, 12], [103, 2], [98, 16],
    [88, 22], [80, 10], [72, 19], [66, 25], [56, 26], [49, 29], [36, 36],
  ],
  [
    [114, -22], [129, -14], [142, -11], [153, -27], [148, -38], [136, -35],
    [115, -34], [114, -22],
  ],
];

function lonLatToVec3(lonDeg: number, latDeg: number): Vec3 {
  const lon = lonDeg * DEG2RAD;
  const lat = latDeg * DEG2RAD;
  const cosLat = Math.cos(lat);
  return [cosLat * Math.cos(lon), cosLat * Math.sin(lon), Math.sin(lat)];
}

function slerpVec3(a: Vec3, b: Vec3, segments: number): Vec3[] {
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const omega = Math.acos(dot);
  const sinOmega = Math.sin(omega);

  const pts: Vec3[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    let x: number;
    let y: number;
    let z: number;
    if (sinOmega < 1e-4) {
      x = a[0] + (b[0] - a[0]) * t;
      y = a[1] + (b[1] - a[1]) * t;
      z = a[2] + (b[2] - a[2]) * t;
      const len = Math.hypot(x, y, z) || 1;
      x /= len;
      y /= len;
      z /= len;
    } else {
      const k1 = Math.sin((1 - t) * omega) / sinOmega;
      const k2 = Math.sin(t * omega) / sinOmega;
      x = k1 * a[0] + k2 * b[0];
      y = k1 * a[1] + k2 * b[1];
      z = k1 * a[2] + k2 * b[2];
    }
    pts.push([x, y, z]);
  }
  return pts;
}

function extractGeoJsonVecRings(geojson: GeoJSON.FeatureCollection): VecRing[] {
  const rings: VecRing[] = [];
  for (const feat of geojson.features || []) {
    const geom = feat.geometry;
    if (!geom) continue;
    if (geom.type === 'Polygon') {
      const outer = geom.coordinates[0];
      if (outer && outer.length >= 3) {
        rings.push({
          points: outer.map((c) => lonLatToVec3(c[0], c[1])),
        });
      }
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates) {
        const outer = poly[0];
        if (outer && outer.length >= 3) {
          rings.push({
            points: outer.map((c) => lonLatToVec3(c[0], c[1])),
          });
        }
      }
    }
  }
  return rings;
}

const FALLBACK_VEC_RINGS: VecRing[] = FALLBACK_LAND_COORDS.map((coords) => ({
  points: coords.map((c) => lonLatToVec3(c[0], c[1])),
}));

const PRECOMPUTED_PORTS = PORTS.map((p) => ({
  ...p,
  vec: lonLatToVec3(p.coords[0], p.coords[1]),
}));

const PRECOMPUTED_CORRIDORS = CORRIDORS.map((c) => ({
  ...c,
  points: slerpVec3(lonLatToVec3(c.from[0], c.from[1]), lonLatToVec3(c.to[0], c.to[1]), 64),
}));

// Precompute graticule unit-vector lines (parallels + meridians)
const GRATICULE_PARALLELS: Vec3[][] = [];
for (let lat = -60; lat <= 60; lat += 30) {
  const line: Vec3[] = [];
  for (let lon = -180; lon <= 180; lon += 4) {
    line.push(lonLatToVec3(lon, lat));
  }
  GRATICULE_PARALLELS.push(line);
}

const GRATICULE_MERIDIANS: Vec3[][] = [];
for (let lon = -180; lon < 180; lon += 30) {
  const line: Vec3[] = [];
  for (let lat = -84; lat <= 84; lat += 4) {
    line.push(lonLatToVec3(lon, lat));
  }
  GRATICULE_MERIDIANS.push(line);
}

// Deterministic quiet starfield for Night canvas (zero flicker or layout shift)
const STARS: Star[] = Array.from({ length: 120 }, (_, i) => {
  const s1 = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  const s2 = Math.sin(i * 93.9898 + 19.193) * 24634.6345;
  const s3 = Math.sin(i * 41.2311 + 53.712) * 19283.4123;
  const frac = (n: number) => n - Math.floor(n);
  return {
    nx: frac(s1),
    ny: frac(s2),
    size: 0.55 + frac(s3) * 1.15,
    alpha: 0.1 + frac(s1 + s2) * 0.3,
    phase: frac(s2 + s3) * Math.PI * 2,
  };
});

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function getArcColor(mode: CorridorMode, isNight: boolean): string {
  if (isNight) {
    // Rose-Magenta / Cyan / Jade deck.gl GlobeView trio
    if (mode === 'AIR') return '#2DE2E6';
    if (mode === 'RAIL' || mode === 'ROAD') return '#2BA88A';
    return '#FF4090';
  }
  // Maritime Blue / Violet / Jade editorial trio
  if (mode === 'AIR') return '#5F509D';
  if (mode === 'RAIL' || mode === 'ROAD') return '#0F6B5B';
  return '#254685';
}

export default function LoginGlobeBackdrop() {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotionPref();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ringsRef = useRef<VecRing[]>(FALLBACK_VEC_RINGS);
  // Start centered over the signature Europe–Gulf–India–SE Asia corridor
  const rotRef = useRef<{ lon: number; lat: number }>({ lon: 56, lat: 18 });
  const dragRef = useRef<{ active: boolean; x: number; y: number; lon: number; lat: number }>({
    active: false,
    x: 0,
    y: 0,
    lon: 56,
    lat: 18,
  });
  const drawFnRef = useRef<((now: number) => void) | null>(null);

  // Load crisp 110m GeoJSON coastlines and re-render static frame under reduced motion
  useEffect(() => {
    let cancelled = false;
    fetch('/data/world-land-110m.geojson')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: GeoJSON.FeatureCollection | null) => {
        if (!cancelled && data && Array.isArray(data.features)) {
          const parsed = extractGeoJsonVecRings(data);
          if (parsed.length > 0) {
            ringsRef.current = parsed;
            if (drawFnRef.current) {
              drawFnRef.current(performance.now());
            }
          }
        }
      })
      .catch(() => {
        // Fallback coastline rings remain active
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    const isNight = theme === 'night';

    const resize = () => {
      width = canvas.clientWidth || window.innerWidth;
      height = canvas.clientHeight || window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      if (reducedMotion && drawFnRef.current) {
        drawFnRef.current(performance.now());
      }
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    let rafId = 0;
    let lastTs = performance.now();

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      if (!reducedMotion && !dragRef.current.active) {
        rotRef.current.lon = (rotRef.current.lon + dt * 2.6) % 360;
      }

      const tSec = reducedMotion ? 2.8 : now / 1000;

      // Orthographic camera basis vectors for (centerLon, centerLat)
      const lam0 = rotRef.current.lon * DEG2RAD;
      const phi0 = rotRef.current.lat * DEG2RAD;
      const cosL = Math.cos(lam0);
      const sinL = Math.sin(lam0);
      const cosP = Math.cos(phi0);
      const sinP = Math.sin(phi0);

      const fwdX = cosP * cosL;
      const fwdY = cosP * sinL;
      const fwdZ = sinP;
      const rgtX = -sinL;
      const rgtY = cosL;
      const upX = -sinP * cosL;
      const upY = -sinP * sinL;
      const upZ = cosP;

      const cx = width * 0.5;
      const cy = height * 0.5;
      const radius = Math.max(195, Math.min(width * 0.45, height * 0.45));

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // ── 1. Ambient Backdrop (Deep Indigo Space / Warm Archival Paper) ──
      if (isNight) {
        const bgGrad = ctx.createRadialGradient(
          cx,
          cy * 0.96,
          radius * 0.25,
          cx,
          cy,
          Math.max(width, height) * 0.78
        );
        bgGrad.addColorStop(0, '#16244E');
        bgGrad.addColorStop(0.5, '#0C1021');
        bgGrad.addColorStop(1, '#070A16');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, width, height);

        // Subtle calm starfield outside the sphere
        for (let i = 0; i < STARS.length; i++) {
          const s = STARS[i];
          const sx = s.nx * width;
          const sy = s.ny * height;
          if (Math.hypot(sx - cx, sy - cy) < radius * 1.07) continue;
          const twinkle = reducedMotion ? 1 : 0.78 + 0.22 * Math.sin(tSec * 0.9 + s.phase);
          ctx.fillStyle = `rgba(210, 226, 255, ${(s.alpha * twinkle).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(sx, sy, s.size, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        const paperGrad = ctx.createRadialGradient(
          cx,
          cy * 0.96,
          radius * 0.15,
          cx,
          cy,
          Math.max(width, height) * 0.78
        );
        paperGrad.addColorStop(0, '#FAF9F4');
        paperGrad.addColorStop(0.58, '#F4F2EA');
        paperGrad.addColorStop(1, '#ECE9DF');
        ctx.fillStyle = paperGrad;
        ctx.fillRect(0, 0, width, height);

        // Quiet 24px cartographic dot-grid
        ctx.fillStyle = 'rgba(28, 27, 24, 0.10)';
        for (let gx = 12; gx < width; gx += 24) {
          for (let gy = 12; gy < height; gy += 24) {
            ctx.fillRect(gx, gy, 1, 1);
          }
        }
      }

      // ── 2. Subtle Orbital Compass Calibration Rings ──
      ctx.save();
      ctx.strokeStyle = isNight ? 'rgba(116, 184, 255, 0.11)' : 'rgba(28, 27, 24, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 24, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = isNight ? 'rgba(116, 184, 255, 0.045)' : 'rgba(28, 27, 24, 0.04)';
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 54, 0, Math.PI * 2);
      ctx.stroke();

      for (let deg = 0; deg < 360; deg += 15) {
        const rad = (deg - rotRef.current.lon * 0.35) * DEG2RAD;
        const isMajor = deg % 45 === 0;
        const rIn = radius + 20;
        const rOut = isMajor ? radius + 29 : radius + 25;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(rad) * rIn, cy + Math.sin(rad) * rIn);
        ctx.lineTo(cx + Math.cos(rad) * rOut, cy + Math.sin(rad) * rOut);
        ctx.strokeStyle = isNight
          ? isMajor
            ? 'rgba(116, 184, 255, 0.32)'
            : 'rgba(116, 184, 255, 0.12)'
          : isMajor
            ? 'rgba(28, 27, 24, 0.22)'
            : 'rgba(28, 27, 24, 0.08)';
        ctx.stroke();
      }
      ctx.restore();

      // ── 3. Outer Fresnel Atmospheric Horizon Bloom ──
      const outerHalo = ctx.createRadialGradient(cx, cy, radius * 0.94, cx, cy, radius * 1.2);
      if (isNight) {
        outerHalo.addColorStop(0, 'rgba(80, 156, 255, 0.0)');
        outerHalo.addColorStop(0.28, 'rgba(80, 156, 255, 0.30)');
        outerHalo.addColorStop(0.55, 'rgba(45, 226, 230, 0.10)');
        outerHalo.addColorStop(1, 'rgba(12, 16, 33, 0)');
      } else {
        outerHalo.addColorStop(0, 'rgba(46, 107, 158, 0.0)');
        outerHalo.addColorStop(0.32, 'rgba(46, 107, 158, 0.14)');
        outerHalo.addColorStop(0.62, 'rgba(138, 187, 255, 0.08)');
        outerHalo.addColorStop(1, 'rgba(244, 242, 234, 0)');
      }
      ctx.fillStyle = outerHalo;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.2, 0, Math.PI * 2);
      ctx.fill();

      // ── 4. Clipped Sphere Interior ──
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.clip();

      // Spherical ocean gradient
      const oceanGrad = ctx.createRadialGradient(
        cx - radius * 0.32,
        cy - radius * 0.3,
        radius * 0.05,
        cx,
        cy,
        radius * 1.04
      );
      if (isNight) {
        oceanGrad.addColorStop(0, '#2B4E9E');
        oceanGrad.addColorStop(0.4, '#1B316B');
        oceanGrad.addColorStop(0.76, '#12214A');
        oceanGrad.addColorStop(1, '#0B142E');
      } else {
        oceanGrad.addColorStop(0, '#F5F9FD');
        oceanGrad.addColorStop(0.45, '#E2ECF5');
        oceanGrad.addColorStop(0.82, '#CCDCEB');
        oceanGrad.addColorStop(1, '#B6CDE2');
      }
      ctx.fillStyle = oceanGrad;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

      // Soft specular ocean highlight
      const specX = cx - radius * 0.34;
      const specY = cy - radius * 0.32;
      const specGrad = ctx.createRadialGradient(specX, specY, radius * 0.02, specX, specY, radius * 0.56);
      if (isNight) {
        specGrad.addColorStop(0, 'rgba(130, 195, 255, 0.20)');
        specGrad.addColorStop(0.45, 'rgba(80, 156, 255, 0.07)');
        specGrad.addColorStop(1, 'rgba(80, 156, 255, 0)');
      } else {
        specGrad.addColorStop(0, 'rgba(255, 255, 255, 0.58)');
        specGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.18)');
        specGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      }
      ctx.fillStyle = specGrad;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

      // Subtle Graticule Meridians & Parallels
      const drawGraticule = (lines: Vec3[][], highlightIdx: number) => {
        for (let l = 0; l < lines.length; l++) {
          const line = lines[l];
          ctx.beginPath();
          let started = false;
          for (let i = 0; i < line.length; i++) {
            const v = line[i];
            const z = v[0] * fwdX + v[1] * fwdY + v[2] * fwdZ;
            if (z > 0) {
              const x = cx + radius * (v[0] * rgtX + v[1] * rgtY);
              const y = cy - radius * (v[0] * upX + v[1] * upY + v[2] * upZ);
              if (!started) {
                ctx.moveTo(x, y);
                started = true;
              } else {
                ctx.lineTo(x, y);
              }
            } else {
              started = false;
            }
          }
          const isPrimary = l === highlightIdx;
          ctx.strokeStyle = isNight
            ? isPrimary
              ? 'rgba(116, 184, 255, 0.15)'
              : 'rgba(116, 184, 255, 0.08)'
            : isPrimary
              ? 'rgba(37, 70, 133, 0.14)'
              : 'rgba(28, 27, 24, 0.065)';
          ctx.lineWidth = isPrimary ? 0.9 : 0.65;
          ctx.stroke();
        }
      };

      drawGraticule(GRATICULE_PARALLELS, 2); // Equator is index 2 (-60, -30, 0)
      drawGraticule(GRATICULE_MERIDIANS, 6); // Prime meridian is index 6

      // Crisp GeoJSON Landmasses with Exact Horizon Intersection Clipping
      ctx.fillStyle = isNight ? '#111A36' : '#FDFCF8';
      ctx.strokeStyle = isNight ? 'rgba(90, 146, 235, 0.55)' : 'rgba(37, 70, 133, 0.28)';
      ctx.lineWidth = isNight ? 0.85 : 0.78;
      ctx.lineJoin = 'round';

      const rings = ringsRef.current;
      for (let rIdx = 0; rIdx < rings.length; rIdx++) {
        const pts = rings[rIdx].points;
        const len = pts.length;
        if (len < 3) continue;

        let anyVisible = false;
        // Quick bounding visibility test
        for (let i = 0; i < len; i += Math.max(1, Math.floor(len / 12))) {
          const v = pts[i];
          if (v[0] * fwdX + v[1] * fwdY + v[2] * fwdZ > -0.05) {
            anyVisible = true;
            break;
          }
        }
        if (!anyVisible) {
          for (let i = 0; i < len; i++) {
            const v = pts[i];
            if (v[0] * fwdX + v[1] * fwdY + v[2] * fwdZ > 0) {
              anyVisible = true;
              break;
            }
          }
        }
        if (!anyVisible) continue;

        ctx.beginPath();
        let pathOpen = false;
        let lastExitAngle: number | null = null;
        let firstEntryAngle: number | null = null;
        let firstPointWasVisible = false;

        let prevV = pts[0];
        let prevZ = prevV[0] * fwdX + prevV[1] * fwdY + prevV[2] * fwdZ;
        let prevX = cx + radius * (prevV[0] * rgtX + prevV[1] * rgtY);
        let prevY = cy - radius * (prevV[0] * upX + prevV[1] * upY + prevV[2] * upZ);

        if (prevZ >= 0) {
          ctx.moveTo(prevX, prevY);
          pathOpen = true;
          firstPointWasVisible = true;
        }

        const addHorizonArc = (fromAng: number, toAng: number) => {
          let delta = toAng - fromAng;
          while (delta > Math.PI) delta -= Math.PI * 2;
          while (delta < -Math.PI) delta += Math.PI * 2;
          ctx.arc(cx, cy, radius, fromAng, toAng, delta < 0);
        };

        for (let i = 1; i < len; i++) {
          const v = pts[i];
          const z = v[0] * fwdX + v[1] * fwdY + v[2] * fwdZ;
          const x = cx + radius * (v[0] * rgtX + v[1] * rgtY);
          const y = cy - radius * (v[0] * upX + v[1] * upY + v[2] * upZ);

          if (prevZ >= 0 && z >= 0) {
            ctx.lineTo(x, y);
          } else if (prevZ >= 0 && z < 0) {
            // Leaving visible hemisphere → intersect horizon plane z = 0
            const t = prevZ / (prevZ - z);
            const ix = prevX + (x - prevX) * t;
            const iy = prevY + (y - prevY) * t;
            const ang = Math.atan2(iy - cy, ix - cx);
            ctx.lineTo(cx + Math.cos(ang) * radius, cy + Math.sin(ang) * radius);
            lastExitAngle = ang;
          } else if (prevZ < 0 && z >= 0) {
            // Entering visible hemisphere → intersect horizon plane z = 0
            const t = prevZ / (prevZ - z);
            const ix = prevX + (x - prevX) * t;
            const iy = prevY + (y - prevY) * t;
            const ang = Math.atan2(iy - cy, ix - cx);
            const hx = cx + Math.cos(ang) * radius;
            const hy = cy + Math.sin(ang) * radius;
            if (!pathOpen) {
              ctx.moveTo(hx, hy);
              pathOpen = true;
              firstEntryAngle = ang;
            } else if (lastExitAngle !== null) {
              addHorizonArc(lastExitAngle, ang);
              lastExitAngle = null;
            } else {
              ctx.lineTo(hx, hy);
            }
            ctx.lineTo(x, y);
          }

          prevV = v;
          prevZ = z;
          prevX = x;
          prevY = y;
        }

        if (!pathOpen) continue;

        if (!firstPointWasVisible && lastExitAngle !== null && firstEntryAngle !== null) {
          addHorizonArc(lastExitAngle, firstEntryAngle);
        }

        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      // Inner terminator depth shadow (lower-right hemisphere falloff)
      const terminator = ctx.createRadialGradient(
        cx - radius * 0.28,
        cy - radius * 0.28,
        radius * 0.36,
        cx + radius * 0.08,
        cy + radius * 0.08,
        radius * 1.05
      );
      terminator.addColorStop(0, 'rgba(0, 0, 0, 0)');
      terminator.addColorStop(
        1,
        isNight ? 'rgba(5, 8, 20, 0.48)' : 'rgba(37, 52, 82, 0.11)'
      );
      ctx.fillStyle = terminator;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

      // Inner Fresnel atmospheric limb glow
      const innerFresnel = ctx.createRadialGradient(cx, cy, radius * 0.72, cx, cy, radius);
      if (isNight) {
        innerFresnel.addColorStop(0, 'rgba(80, 156, 255, 0)');
        innerFresnel.addColorStop(0.68, 'rgba(80, 156, 255, 0.14)');
        innerFresnel.addColorStop(0.9, 'rgba(100, 195, 255, 0.32)');
        innerFresnel.addColorStop(1, 'rgba(175, 228, 255, 0.56)');
      } else {
        innerFresnel.addColorStop(0, 'rgba(255, 255, 255, 0)');
        innerFresnel.addColorStop(0.76, 'rgba(138, 187, 255, 0.10)');
        innerFresnel.addColorStop(0.94, 'rgba(138, 187, 255, 0.22)');
        innerFresnel.addColorStop(1, 'rgba(255, 255, 255, 0.58)');
      }
      ctx.fillStyle = innerFresnel;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

      // Clean hub dots + legible labels on front hemisphere
      for (let pIdx = 0; pIdx < PRECOMPUTED_PORTS.length; pIdx++) {
        const port = PRECOMPUTED_PORTS[pIdx];
        const v = port.vec;
        const z = v[0] * fwdX + v[1] * fwdY + v[2] * fwdZ;
        if (z <= 0.04) continue;

        const vis = smoothstep(0.04, 0.22, z);
        const px = cx + radius * (v[0] * rgtX + v[1] * rgtY);
        const py = cy - radius * (v[0] * upX + v[1] * upY + v[2] * upZ);

        // Subtle pulse ring on major labeled hubs
        if (port.showLabel) {
          const pulseWave = reducedMotion ? 0.35 : (tSec * 0.45 + pIdx * 0.29) % 1;
          ctx.beginPath();
          ctx.arc(px, py, 4.5 + pulseWave * 9, 0, Math.PI * 2);
          ctx.strokeStyle = isNight ? '#74B8FF' : '#254685';
          ctx.globalAlpha = (1 - pulseWave) * (isNight ? 0.45 : 0.32) * vis;
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        // Hub core dot
        ctx.globalAlpha = vis;
        ctx.beginPath();
        ctx.arc(px, py, port.showLabel ? 3.2 : 2.1, 0, Math.PI * 2);
        ctx.fillStyle = isNight ? '#D8EBFF' : '#254685';
        ctx.fill();

        if (port.showLabel) {
          ctx.beginPath();
          ctx.arc(px, py, 5.5, 0, Math.PI * 2);
          ctx.strokeStyle = isNight ? 'rgba(116, 184, 255, 0.4)' : 'rgba(37, 70, 133, 0.28)';
          ctx.lineWidth = 0.9;
          ctx.stroke();

          const labelVis = smoothstep(0.18, 0.34, z);
          if (labelVis > 0.02) {
            const ox = port.labelOffset ? port.labelOffset[0] : 8;
            const oy = port.labelOffset ? port.labelOffset[1] : 3;
            ctx.globalAlpha = labelVis * 0.92;
            ctx.font = '500 9.5px "IBM Plex Mono", ui-monospace, monospace';
            ctx.lineJoin = 'round';
            ctx.lineWidth = 3;
            ctx.strokeStyle = isNight ? 'rgba(12, 20, 48, 0.85)' : 'rgba(245, 249, 253, 0.9)';
            ctx.strokeText(port.code, px + ox, py + oy);
            ctx.fillStyle = isNight ? '#DCE8F8' : '#1E2D45';
            ctx.fillText(port.code, px + ox, py + oy);
          }
        }
        ctx.globalAlpha = 1;
      }

      ctx.restore(); // unclip sphere for elevated arcs

      // ── 5. Crisp Fresnel Horizon Rim Stroke ──
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = isNight ? 'rgba(110, 182, 255, 0.65)' : 'rgba(37, 70, 133, 0.24)';
      ctx.lineWidth = isNight ? 1.35 : 1;
      ctx.stroke();

      // ── 6. Delicate Multi-Color Great-Circle Arcs + Glowing Head Pulses ──
      for (let cIdx = 0; cIdx < PRECOMPUTED_CORRIDORS.length; cIdx++) {
        const corridor = PRECOMPUTED_CORRIDORS[cIdx];
        const color = getArcColor(corridor.mode, isNight);
        const pts = corridor.points;
        const total = pts.length;

        const projX = new Float64Array(total);
        const projY = new Float64Array(total);
        const projZ = new Float64Array(total);

        for (let i = 0; i < total; i++) {
          const frac = i / (total - 1);
          const arch = 1 + Math.sin(frac * Math.PI) * corridor.archHeight;
          const v = pts[i];
          const z = v[0] * fwdX + v[1] * fwdY + v[2] * fwdZ;
          projX[i] = cx + radius * arch * (v[0] * rgtX + v[1] * rgtY);
          projY[i] = cy - radius * arch * (v[0] * upX + v[1] * upY + v[2] * upZ);
          projZ[i] = z;
        }

        // Base corridor arc (delicate, calm opacity)
        ctx.save();
        ctx.beginPath();
        let activeSeg = false;
        for (let i = 0; i < total; i++) {
          if (projZ[i] > 0.01) {
            if (!activeSeg) {
              ctx.moveTo(projX[i], projY[i]);
              activeSeg = true;
            } else {
              ctx.lineTo(projX[i], projY[i]);
            }
          } else {
            activeSeg = false;
          }
        }
        ctx.strokeStyle = color;
        ctx.globalAlpha = isNight ? 0.36 : 0.34;
        ctx.lineWidth = corridor.mode === 'AIR' ? 1.15 : 1.25;
        if (corridor.mode === 'AIR') {
          ctx.setLineDash([3, 4]);
        } else if (corridor.mode === 'ROAD') {
          ctx.setLineDash([2, 3]);
        }
        ctx.stroke();
        ctx.restore();

        // Smooth sub-segment animated head pulse + gradient trailing wake
        const progress = (tSec * corridor.speed + corridor.offset) % 1;
        const headF = progress * (total - 1);
        const headIdx = Math.min(total - 2, Math.floor(headF));
        const segT = headF - headIdx;

        const hz = projZ[headIdx] + (projZ[headIdx + 1] - projZ[headIdx]) * segT;
        const hx = projX[headIdx] + (projX[headIdx + 1] - projX[headIdx]) * segT;
        const hy = projY[headIdx] + (projY[headIdx + 1] - projY[headIdx]) * segT;

        // Faint fading trailing wake (~14 samples behind head)
        const tailLen = 14;
        const startTail = Math.max(0, headIdx - tailLen);
        ctx.save();
        ctx.lineCap = 'round';
        for (let j = startTail; j <= headIdx; j++) {
          const z0 = projZ[j];
          const z1 = j === headIdx ? hz : projZ[j + 1];
          if (z0 <= 0.02 || z1 <= 0.02) continue;

          const x0 = projX[j];
          const y0 = projY[j];
          const x1 = j === headIdx ? hx : projX[j + 1];
          const y1 = j === headIdx ? hy : projY[j + 1];
          const fade = (j - startTail + 1) / (headIdx - startTail + 1);
          const limbVis = smoothstep(0.02, 0.16, Math.min(z0, z1));

          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.strokeStyle = color;
          ctx.globalAlpha = fade * fade * (isNight ? 0.92 : 0.78) * limbVis;
          ctx.lineWidth = 1 + fade * 1.4;
          ctx.stroke();
        }
        ctx.restore();

        // Glowing head pulse
        if (hz > 0.04) {
          const headVis = smoothstep(0.04, 0.18, hz);
          const haloR = isNight ? 10 : 7.5;
          const headHalo = ctx.createRadialGradient(hx, hy, 0.5, hx, hy, haloR);
          headHalo.addColorStop(0, color);
          headHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');

          ctx.save();
          ctx.globalAlpha = (isNight ? 0.65 : 0.36) * headVis;
          ctx.fillStyle = headHalo;
          ctx.beginPath();
          ctx.arc(hx, hy, haloR, 0, Math.PI * 2);
          ctx.fill();

          ctx.globalAlpha = headVis;
          ctx.beginPath();
          ctx.arc(hx, hy, isNight ? 2.4 : 2.5, 0, Math.PI * 2);
          ctx.fillStyle = isNight ? '#FFFFFF' : color;
          ctx.fill();
          ctx.restore();
        }
      }

      ctx.restore();

      if (!reducedMotion) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    drawFnRef.current = drawFrame;
    rafId = requestAnimationFrame(drawFrame);

    return () => {
      drawFnRef.current = null;
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [theme, reducedMotion]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = {
      active: true,
      x: e.clientX,
      y: e.clientY,
      lon: rotRef.current.lon,
      lat: rotRef.current.lat,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    rotRef.current.lon = dragRef.current.lon - dx * 0.26;
    rotRef.current.lat = Math.max(-55, Math.min(55, dragRef.current.lat + dy * 0.2));
    if (reducedMotion && drawFnRef.current) {
      drawFnRef.current(performance.now());
    }
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  return (
    <div
      className="fixed inset-0 z-0 overflow-hidden select-none"
      aria-hidden="true"
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        className="w-full h-full block cursor-grab active:cursor-grabbing"
      />
    </div>
  );
}
