'use client';

import React, { useEffect, useRef } from 'react';
import { useTheme } from '@/store/useThemeStore';
import { useReducedMotionPref } from '@/hooks/useReducedMotionPref';

interface LoadingGlobeProps {
  caption?: string;
  progress?: number;
  className?: string;
  size?: number;
}

type Vec3 = [number, number, number];

interface VecRing {
  points: Vec3[];
}

interface MiniArc {
  from: [number, number];
  to: [number, number];
  speed: number;
  offset: number;
  lift: number;
  tone: 'primary' | 'secondary' | 'tertiary';
}

const DEG2RAD = Math.PI / 180;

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

const MINI_ARCS: MiniArc[] = [
  { from: [72.95, 18.95], to: [4.48, 51.92], speed: 0.42, offset: 0.05, lift: 0.14, tone: 'primary' },
  { from: [103.85, 1.29], to: [55.06, 25.01], speed: 0.36, offset: 0.42, lift: 0.1, tone: 'secondary' },
  { from: [121.47, 31.23], to: [-118.24, 33.74], speed: 0.45, offset: 0.68, lift: 0.18, tone: 'tertiary' },
  { from: [-74.0, 40.71], to: [4.48, 51.92], speed: 0.39, offset: 0.24, lift: 0.16, tone: 'primary' },
  { from: [31.03, -29.86], to: [72.95, 18.95], speed: 0.32, offset: 0.8, lift: 0.11, tone: 'tertiary' },
];

const PRECOMPUTED_MINI_ARCS = MINI_ARCS.map((arc) => ({
  ...arc,
  pts: slerpVec3(lonLatToVec3(arc.from[0], arc.from[1]), lonLatToVec3(arc.to[0], arc.to[1]), 36),
}));

const FALLBACK_COASTS: [number, number][][] = [
  [[-165, 65], [-100, 70], [-60, 50], [-78, 25], [-96, 26], [-84, 9], [-115, 30], [-130, 54], [-165, 65]],
  [[-76, 8], [-35, -7], [-50, -30], [-68, -54], [-74, -30], [-81, -4], [-76, 8]],
  [[-9, 38], [5, 52], [18, 68], [42, 66], [44, 42], [24, 37], [10, 44], [-9, 38]],
  [[-17, 15], [10, 37], [34, 30], [51, 11], [35, -26], [19, -35], [10, 2], [-17, 15]],
  [[38, 36], [62, 60], [135, 68], [165, 62], [140, 40], [116, 22], [103, 2], [80, 10], [66, 25], [38, 36]],
  [[114, -22], [138, -12], [152, -30], [136, -35], [114, -22]],
];

const FALLBACK_VEC_RINGS: VecRing[] = FALLBACK_COASTS.map((ring) => ({
  points: ring.map(([lon, lat]) => lonLatToVec3(lon, lat)),
}));

function extractRings(fc: GeoJSON.FeatureCollection): VecRing[] {
  const out: VecRing[] = [];
  for (const feat of fc.features || []) {
    const geom = feat.geometry;
    if (!geom) continue;
    if (geom.type === 'Polygon') {
      const outer = geom.coordinates[0];
      if (outer && outer.length >= 3) {
        out.push({ points: outer.map((c) => lonLatToVec3(c[0], c[1])) });
      }
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates) {
        const outer = poly[0];
        if (outer && outer.length >= 3) {
          out.push({ points: outer.map((c) => lonLatToVec3(c[0], c[1])) });
        }
      }
    }
  }
  return out;
}

export default function LoadingGlobe({
  caption = 'Loading shipments…',
  progress,
  className = '',
  size = 132,
}: LoadingGlobeProps) {
  const { theme } = useTheme();
  const reduced = useReducedMotionPref();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ringsRef = useRef<VecRing[]>(FALLBACK_VEC_RINGS);

  const clampedDim = Math.max(88, Math.min(size, 180));
  const hasDeterminate = typeof progress === 'number' && Number.isFinite(progress);
  const clampedProgress = hasDeterminate ? Math.max(0, Math.min(100, progress)) : 0;

  useEffect(() => {
    let cancelled = false;
    fetch('/data/world-land-110m.geojson')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: GeoJSON.FeatureCollection | null) => {
        if (!cancelled && data && Array.isArray(data.features)) {
          const parsed = extractRings(data);
          if (parsed.length > 0) ringsRef.current = parsed;
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isNight = theme === 'night';
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(clampedDim * dpr);
    canvas.height = Math.round(clampedDim * dpr);

    let rafId = 0;
    const startMs = performance.now();

    const toneColor = (tone: MiniArc['tone']) => {
      if (isNight) {
        if (tone === 'primary') return '#2DE2E6';
        if (tone === 'secondary') return '#FF4090';
        return '#3EC9A7';
      }
      if (tone === 'primary') return '#2E6B9E';
      if (tone === 'secondary') return '#5F509D';
      return '#0F6B5B';
    };

    const draw = (now: number) => {
      const tSec = reduced ? 1.4 : (now - startMs) / 1000;
      const cx = clampedDim / 2;
      const cy = clampedDim / 2;
      const radius = clampedDim * 0.34;

      const lonDeg = 54 + (reduced ? 0 : tSec * 22);
      const latDeg = 18 + (reduced ? 0 : Math.sin(tSec * 0.55) * 4);
      const lam0 = lonDeg * DEG2RAD;
      const phi0 = latDeg * DEG2RAD;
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

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, clampedDim, clampedDim);

      // Subtle atmospheric halo tight to the mini-globe
      const halo = ctx.createRadialGradient(cx, cy, radius * 0.85, cx, cy, radius * 1.24);
      if (isNight) {
        halo.addColorStop(0, 'rgba(80, 156, 255, 0)');
        halo.addColorStop(0.55, 'rgba(80, 156, 255, 0.24)');
        halo.addColorStop(1, 'rgba(12, 16, 33, 0)');
      } else {
        halo.addColorStop(0, 'rgba(46, 107, 158, 0)');
        halo.addColorStop(0.6, 'rgba(46, 107, 158, 0.14)');
        halo.addColorStop(1, 'rgba(244, 242, 234, 0)');
      }
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.24, 0, Math.PI * 2);
      ctx.fill();

      // Tilted dashed orbital telemetry ring (distinct from login backdrop)
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.32);
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 1.36, radius * 0.44, 0, Math.PI, Math.PI * 2);
      ctx.strokeStyle = isNight ? 'rgba(116, 184, 255, 0.28)' : 'rgba(46, 107, 158, 0.25)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.stroke();
      ctx.restore();

      // Sphere clip
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.clip();

      // Spherical ocean gradient
      const oceanGrad = ctx.createRadialGradient(
        cx - radius * 0.34,
        cy - radius * 0.32,
        radius * 0.06,
        cx,
        cy,
        radius * 1.05
      );
      if (isNight) {
        oceanGrad.addColorStop(0, '#2B4E9E');
        oceanGrad.addColorStop(0.55, '#15285A');
        oceanGrad.addColorStop(1, '#0B132B');
      } else {
        oceanGrad.addColorStop(0, '#F5FAFE');
        oceanGrad.addColorStop(0.58, '#D7E5F2');
        oceanGrad.addColorStop(1, '#B4CCE2');
      }
      ctx.fillStyle = oceanGrad;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

      // Subtle equator & meridian hairlines
      ctx.strokeStyle = isNight ? 'rgba(116, 184, 255, 0.14)' : 'rgba(37, 70, 133, 0.14)';
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      let started = false;
      for (let lon = -180; lon <= 180; lon += 10) {
        const v = lonLatToVec3(lon, 0);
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
      ctx.stroke();

      // Coastlines
      ctx.fillStyle = isNight ? '#111A36' : '#FCFBF8';
      ctx.strokeStyle = isNight ? 'rgba(104, 162, 245, 0.62)' : 'rgba(37, 70, 133, 0.36)';
      ctx.lineWidth = 0.7;
      const rings = ringsRef.current;
      for (let r = 0; r < rings.length; r++) {
        const pts = rings[r].points;
        let visible = false;
        for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 8))) {
          const v = pts[i];
          if (v[0] * fwdX + v[1] * fwdY + v[2] * fwdZ > 0) {
            visible = true;
            break;
          }
        }
        if (!visible) continue;

        ctx.beginPath();
        let open = false;
        for (let i = 0; i < pts.length; i++) {
          const v = pts[i];
          const z = v[0] * fwdX + v[1] * fwdY + v[2] * fwdZ;
          if (z >= 0) {
            const x = cx + radius * (v[0] * rgtX + v[1] * rgtY);
            const y = cy - radius * (v[0] * upX + v[1] * upY + v[2] * upZ);
            if (!open) {
              ctx.moveTo(x, y);
              open = true;
            } else {
              ctx.lineTo(x, y);
            }
          } else if (open) {
            const ang = Math.atan2(
              -(v[0] * upX + v[1] * upY + v[2] * upZ),
              v[0] * rgtX + v[1] * rgtY
            );
            ctx.lineTo(cx + Math.cos(ang) * radius, cy + Math.sin(ang) * radius);
          }
        }
        if (open) {
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }

      // Soft inner Fresnel rim
      const rimGrad = ctx.createRadialGradient(cx, cy, radius * 0.72, cx, cy, radius);
      if (isNight) {
        rimGrad.addColorStop(0, 'rgba(80, 156, 255, 0)');
        rimGrad.addColorStop(1, 'rgba(130, 200, 255, 0.34)');
      } else {
        rimGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
        rimGrad.addColorStop(1, 'rgba(255, 255, 255, 0.45)');
      }
      ctx.fillStyle = rimGrad;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

      ctx.restore(); // unclip sphere

      // Crisp sphere horizon stroke
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = isNight ? 'rgba(116, 184, 255, 0.65)' : 'rgba(37, 70, 133, 0.3)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Animated great-circle freight arcs with glowing heads
      for (const arc of PRECOMPUTED_MINI_ARCS) {
        const col = toneColor(arc.tone);
        const pts = arc.pts;
        const n = pts.length;
        ctx.save();
        ctx.beginPath();
        let active = false;
        const px: number[] = new Array(n);
        const py: number[] = new Array(n);
        const pz: number[] = new Array(n);
        for (let i = 0; i < n; i++) {
          const frac = i / (n - 1);
          const arch = 1 + Math.sin(frac * Math.PI) * arc.lift;
          const v = pts[i];
          const z = v[0] * fwdX + v[1] * fwdY + v[2] * fwdZ;
          px[i] = cx + radius * arch * (v[0] * rgtX + v[1] * rgtY);
          py[i] = cy - radius * arch * (v[0] * upX + v[1] * upY + v[2] * upZ);
          pz[i] = z;
          if (z > 0.02) {
            if (!active) {
              ctx.moveTo(px[i], py[i]);
              active = true;
            } else {
              ctx.lineTo(px[i], py[i]);
            }
          } else {
            active = false;
          }
        }
        ctx.strokeStyle = col;
        ctx.globalAlpha = isNight ? 0.5 : 0.42;
        ctx.lineWidth = 1.1;
        ctx.stroke();

        const prog = (tSec * arc.speed + arc.offset) % 1;
        const headIdx = Math.min(n - 1, Math.floor(prog * (n - 1)));
        if (pz[headIdx] > 0.05) {
          ctx.globalAlpha = 1;
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(px[headIdx], py[headIdx], 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Front half of tilted orbital ring + moving telemetry satellite dot
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.32);
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 1.36, radius * 0.44, 0, 0, Math.PI);
      ctx.strokeStyle = isNight ? 'rgba(45, 226, 230, 0.55)' : 'rgba(46, 107, 158, 0.45)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 4]);
      ctx.stroke();

      const satAng = reduced ? 0.7 : tSec * 1.35;
      const sx = Math.cos(satAng) * radius * 1.36;
      const sy = Math.sin(satAng) * radius * 0.44;
      if (Math.sin(satAng) > -0.15) {
        ctx.setLineDash([]);
        ctx.fillStyle = isNight ? '#2DE2E6' : '#2E6B9E';
        ctx.beginPath();
        ctx.arc(sx, sy, 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = isNight ? 'rgba(45, 226, 230, 0.35)' : 'rgba(46, 107, 158, 0.25)';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(sx, sy, 3.6, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      ctx.restore();

      if (!reduced) {
        rafId = requestAnimationFrame(draw);
      }
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [theme, reduced, clampedDim]);

  return (
    <div
      className={`flex flex-col items-center justify-center px-4 py-6 select-none w-full ${className}`}
      role="status"
      aria-live="polite"
      aria-label={caption}
    >
      <style>{`
        @keyframes nexaIndeterminateSlide {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(300%); }
        }
        .nexa-progress-indeterminate {
          animation: nexaIndeterminateSlide 1.5s cubic-bezier(0.4, 0, 0.2, 1) infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .nexa-progress-indeterminate {
            animation: none !important;
            transform: translateX(0) !important;
            width: 45% !important;
            opacity: 0.6;
          }
        }
      `}</style>

      <div
        className="relative flex items-center justify-center"
        style={{ width: clampedDim, height: clampedDim }}
      >
        <canvas
          ref={canvasRef}
          style={{ width: clampedDim, height: clampedDim }}
          className="block"
          aria-hidden="true"
        />
      </div>

      {/* Caption & slim progress track */}
      <div className="mt-2 flex flex-col items-center gap-2 w-full max-w-[180px]">
        <div
          className="flex items-center gap-1.5 font-ui text-[12.5px] font-medium tracking-[-0.01em]"
          style={{ color: 'var(--ink-body)' }}
        >
          <span>{caption}</span>
        </div>

        <div
          className="relative h-[2px] w-full overflow-hidden rounded-full"
          style={{ backgroundColor: 'var(--border)' }}
        >
          {hasDeterminate ? (
            <div
              className="h-full rounded-full transition-[width] duration-300 ease-out"
              style={{
                width: `${clampedProgress}%`,
                backgroundColor: 'var(--accent-primary)',
              }}
            />
          ) : (
            <div
              className="nexa-progress-indeterminate absolute inset-y-0 left-0 w-1/3 rounded-full"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
