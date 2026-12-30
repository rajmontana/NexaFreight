'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ThemeMode } from '@/types/panels';
import { getTrajectoryHex } from './globeLighting';
import { MAJOR_CHOKEPOINTS, MODE_DISPLAY_META } from './mapGeometry';
import type { TransportModeKey } from './globeMath';
import { normalizeWorldLandForFill } from './worldLand';

export interface FallbackRoute {
  id: string;
  shipmentId: string;
  mode: TransportModeKey;
  label: string;
  disrupted: boolean;
  segments: [number, number][][];
}

export interface FallbackAsset {
  id: string;
  shipmentId: string;
  mode: TransportModeKey;
  lng: number;
  lat: number;
  heading: number;
  label: string;
  lane: string;
  disrupted: boolean;
}

export interface FallbackPort {
  id: string;
  locode: string;
  name: string;
  lng: number;
  lat: number;
  kind: 'port' | 'warehouse';
}

export interface FallbackDisruption {
  id: string;
  lng: number;
  lat: number;
  severity: string;
  label: string;
  shipmentId: string;
}

interface FallbackWorldMapProps {
  theme: ThemeMode;
  routes: FallbackRoute[];
  assets: FallbackAsset[];
  ports: FallbackPort[];
  disruptions: FallbackDisruption[];
  showPorts: boolean;
  showDisruptions: boolean;
  showChokepoints: boolean;
  showLabels: boolean;
  selectedShipmentId?: string | null;
  flyToLocation?: { lat: number; lng: number; zoom?: number; ts: number } | null;
  focusTarget?: { shipmentId: string; ts: number } | null;
  onSelectShipment?: (shipmentId: string, label: string, mode?: TransportModeKey) => void;
  onMouseCoords?: (coords: { lat: number; lng: number }) => void;
  zoomOverride?: { delta: number; ts: number } | null;
  onResetRef?: (fn: () => void) => void;
}

const VB_W = 1000;
const VB_H = 500;

function project(lng: number, lat: number): [number, number] {
  const x = ((lng + 180) / 360) * VB_W;
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const y = ((90 - clampedLat) / 180) * VB_H;
  return [x, y];
}

function unproject(x: number, y: number): { lng: number; lat: number } {
  const lng = (x / VB_W) * 360 - 180;
  const lat = 90 - (y / VB_H) * 180;
  return { lng: Math.max(-180, Math.min(180, lng)), lat: Math.max(-85, Math.min(85, lat)) };
}

function ringToPath(ring: [number, number][]): string {
  if (ring.length < 2) return '';
  let d = '';
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = project(ring[i][0], ring[i][1]);
    d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
  }
  return `${d}Z`;
}

function lineToPath(pts: [number, number][]): string {
  if (pts.length < 2) return '';
  let d = '';
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = project(pts[i][0], pts[i][1]);
    const jump = i > 0 && Math.abs(pts[i][0] - pts[i - 1][0]) > 180;
    d += `${i === 0 || jump ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
  }
  return d;
}

export default function FallbackWorldMap({
  theme,
  routes,
  assets,
  ports,
  disruptions,
  showPorts,
  showDisruptions,
  showChokepoints,
  showLabels,
  selectedShipmentId,
  flyToLocation,
  focusTarget,
  onSelectShipment,
  onMouseCoords,
  zoomOverride,
  onResetRef,
}: FallbackWorldMapProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [landPaths, setLandPaths] = useState<string[]>([]);
  const [view, setView] = useState<{ cx: number; cy: number; scale: number }>({
    cx: project(54, 20)[0],
    cy: project(54, 20)[1],
    scale: 1.35,
  });
  const [drag, setDrag] = useState<{ startX: number; startY: number; cx: number; cy: number } | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; title: string; sub?: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/data/world-land-110m.geojson')
      .then((r) => (r.ok ? r.json() : null))
      .then((raw) => {
        if (cancelled || !raw) return;
        const fc = normalizeWorldLandForFill(raw as GeoJSON.FeatureCollection, 'mercator');
        const paths: string[] = [];
        for (const f of fc.features) {
          const g = f.geometry;
          if (!g) continue;
          if (g.type === 'Polygon') {
            for (const ring of g.coordinates) {
              const d = ringToPath(ring as [number, number][]);
              if (d) paths.push(d);
            }
          } else if (g.type === 'MultiPolygon') {
            for (const poly of g.coordinates) {
              for (const ring of poly) {
                const d = ringToPath(ring as [number, number][]);
                if (d) paths.push(d);
              }
            }
          }
        }
        setLandPaths(paths);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!onResetRef) return;
    onResetRef(() => {
      const [cx, cy] = project(54, 20);
      setView({ cx, cy, scale: 1.35 });
    });
  }, [onResetRef]);

  useEffect(() => {
    if (!flyToLocation) return;
    const [cx, cy] = project(flyToLocation.lng, flyToLocation.lat);
    const scale = flyToLocation.zoom ? Math.max(1, Math.min(8, flyToLocation.zoom * 0.72)) : 2.6;
    setView({ cx, cy, scale });
  }, [flyToLocation]);

  useEffect(() => {
    if (!focusTarget?.shipmentId) return;
    const asset = assets.find((a) => a.shipmentId === focusTarget.shipmentId);
    if (asset) {
      const [cx, cy] = project(asset.lng, asset.lat);
      setView((prev) => ({ cx, cy, scale: Math.max(prev.scale, 3.0) }));
    }
  }, [focusTarget, assets]);

  useEffect(() => {
    if (!zoomOverride) return;
    setView((v) => ({
      ...v,
      scale: Math.max(1, Math.min(10, v.scale * (zoomOverride.delta > 0 ? 1.3 : 1 / 1.3))),
    }));
  }, [zoomOverride]);

  const vbWidth = VB_W / view.scale;
  const vbHeight = VB_H / view.scale;
  const vbX = Math.max(0, Math.min(VB_W - vbWidth, view.cx - vbWidth / 2));
  const vbY = Math.max(0, Math.min(VB_H - vbHeight, view.cy - vbHeight / 2));

  const night = theme === 'night';
  const ocean = night ? '#0B142C' : '#C9DCEB';
  const landFill = night ? '#152447' : '#F6F4EC';
  const landStroke = night ? '#273D6E' : '#B7C4CE';
  const gridStroke = night ? 'rgba(120,160,220,0.09)' : 'rgba(40,65,95,0.08)';
  const labelFill = night ? '#D6E3FA' : '#1E2A38';
  const labelHalo = night ? '#0B142C' : '#F6F4EC';
  const iconSize = Math.max(9, 20 / Math.sqrt(view.scale));

  const graticules = useMemo(() => {
    const out: string[] = [];
    for (let lng = -150; lng <= 150; lng += 30) {
      const [x1, y1] = project(lng, -85);
      const [x2, y2] = project(lng, 85);
      out.push(`M${x1},${y1}L${x2},${y2}`);
    }
    for (let lat = -60; lat <= 60; lat += 30) {
      const [x1, y1] = project(-180, lat);
      const [x2, y2] = project(180, lat);
      out.push(`M${x1},${y1}L${x2},${y2}`);
    }
    return out;
  }, []);

  const toWorldCoords = (clientX: number, clientY: number) => {
    const el = svgRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const px = (clientX - rect.left) / rect.width;
    const py = (clientY - rect.top) / rect.height;
    return { x: vbX + px * vbWidth, y: vbY + py * vbHeight, rect };
  };

  return (
    <div className="relative w-full h-full overflow-hidden" style={{ backgroundColor: ocean }}>
      <svg
        ref={svgRef}
        viewBox={`${vbX.toFixed(2)} ${vbY.toFixed(2)} ${vbWidth.toFixed(2)} ${vbHeight.toFixed(2)}`}
        preserveAspectRatio="xMidYMid slice"
        className={`w-full h-full block ${drag ? 'cursor-grabbing' : 'cursor-grab'}`}
        aria-label="Control Tower Freight Map (2D SVG Fallback)"
        onWheel={(e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
          setView((v) => ({ ...v, scale: Math.max(1, Math.min(10, v.scale * factor)) }));
        }}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('[data-hit="1"]')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ startX: e.clientX, startY: e.clientY, cx: view.cx, cy: view.cy });
        }}
        onPointerMove={(e) => {
          const w = toWorldCoords(e.clientX, e.clientY);
          if (w && onMouseCoords) {
            onMouseCoords(unproject(w.x, w.y));
          }
          if (drag && w) {
            const dx = ((e.clientX - drag.startX) / w.rect.width) * vbWidth;
            const dy = ((e.clientY - drag.startY) / w.rect.height) * vbHeight;
            setView((v) => ({
              ...v,
              cx: Math.max(vbWidth / 2, Math.min(VB_W - vbWidth / 2, drag.cx - dx)),
              cy: Math.max(vbHeight / 2, Math.min(VB_H - vbHeight / 2, drag.cy - dy)),
            }));
          }
        }}
        onPointerUp={() => setDrag(null)}
        onPointerCancel={() => setDrag(null)}
        onMouseLeave={() => setTip(null)}
      >
        {/* Subtle graticules */}
        {graticules.map((d, i) => (
          <path key={i} d={d} stroke={gridStroke} strokeWidth={0.5 / Math.sqrt(view.scale)} fill="none" />
        ))}

        {/* World landmasses */}
        <g>
          {landPaths.map((d, i) => (
            <path
              key={i}
              d={d}
              fill={landFill}
              stroke={landStroke}
              strokeWidth={0.55 / Math.sqrt(view.scale)}
            />
          ))}
        </g>

        {/* Freight routes */}
        <g>
          {routes.map((r) => {
            const selected = Boolean(selectedShipmentId && r.shipmentId === selectedShipmentId);
            const color = getTrajectoryHex(r.mode, theme, r.disrupted);
            return r.segments.map((seg, idx) => {
              const d = lineToPath(seg);
              if (!d) return null;
              return (
                <path
                  key={`${r.id}-${idx}`}
                  data-hit="1"
                  d={d}
                  fill="none"
                  stroke={color}
                  strokeWidth={(selected ? 2.6 : 1.4) / Math.sqrt(view.scale)}
                  strokeOpacity={selected ? 0.95 : r.disrupted ? 0.85 : 0.65}
                  strokeDasharray={r.mode === 'AIR' ? `${3 / Math.sqrt(view.scale)} ${3 / Math.sqrt(view.scale)}` : undefined}
                  className="cursor-pointer"
                  onClick={() => onSelectShipment?.(r.shipmentId, r.label, r.mode)}
                  onMouseMove={(e) => {
                    const rect = svgRef.current?.getBoundingClientRect();
                    if (!rect) return;
                    setTip({
                      x: e.clientX - rect.left + 12,
                      y: e.clientY - rect.top - 10,
                      title: r.label,
                      sub: `${MODE_DISPLAY_META[r.mode].label} corridor`,
                    });
                  }}
                />
              );
            });
          })}
        </g>

        {/* Chokepoints */}
        {showChokepoints &&
          MAJOR_CHOKEPOINTS.map((c) => {
            const [x, y] = project(c.lng, c.lat);
            return (
              <g key={c.id}>
                <circle
                  cx={x}
                  cy={y}
                  r={2.4 / Math.sqrt(view.scale)}
                  fill={night ? '#D4A032' : '#A7531B'}
                  fillOpacity={0.85}
                />
                {showLabels && (
                  <text
                    x={x + 4 / Math.sqrt(view.scale)}
                    y={y + 2 / Math.sqrt(view.scale)}
                    fontSize={6.5 / Math.sqrt(view.scale)}
                    fill={labelFill}
                    stroke={labelHalo}
                    strokeWidth={1.6 / Math.sqrt(view.scale)}
                    paintOrder="stroke"
                    className="pointer-events-none select-none font-ui"
                  >
                    {c.name}
                  </text>
                )}
              </g>
            );
          })}

        {/* Ports & warehouses */}
        {showPorts &&
          ports.map((p) => {
            const [x, y] = project(p.lng, p.lat);
            return (
              <g key={p.id}>
                <circle
                  cx={x}
                  cy={y}
                  r={2.2 / Math.sqrt(view.scale)}
                  fill={p.kind === 'warehouse' ? (night ? '#9BB2D1' : '#52606D') : night ? '#509CFF' : '#2E6B9E'}
                  stroke={night ? '#0B142C' : '#FFFFFF'}
                  strokeWidth={0.7 / Math.sqrt(view.scale)}
                />
                {showLabels && p.kind === 'port' && (
                  <text
                    x={x}
                    y={y + 7.5 / Math.sqrt(view.scale)}
                    textAnchor="middle"
                    fontSize={6 / Math.sqrt(view.scale)}
                    fontWeight={600}
                    fill={labelFill}
                    stroke={labelHalo}
                    strokeWidth={1.4 / Math.sqrt(view.scale)}
                    paintOrder="stroke"
                    className="pointer-events-none select-none font-mono"
                  >
                    {p.locode}
                  </text>
                )}
              </g>
            );
          })}

        {/* Active disruption markers */}
        {showDisruptions &&
          disruptions.map((d) => {
            const [x, y] = project(d.lng, d.lat);
            const r = 6 / Math.sqrt(view.scale);
            return (
              <g
                key={d.id}
                data-hit="1"
                className="cursor-pointer"
                onClick={() => onSelectShipment?.(d.shipmentId, d.label)}
                onMouseMove={(e) => {
                  const rect = svgRef.current?.getBoundingClientRect();
                  if (!rect) return;
                  setTip({
                    x: e.clientX - rect.left + 12,
                    y: e.clientY - rect.top - 10,
                    title: d.label,
                    sub: `${d.severity} alert`,
                  });
                }}
              >
                <circle
                  cx={x}
                  cy={y}
                  r={r}
                  fill={night ? '#E54D62' : '#B63245'}
                  fillOpacity={0.22}
                  stroke={night ? '#FF6B7F' : '#B63245'}
                  strokeWidth={1 / Math.sqrt(view.scale)}
                />
                <circle
                  cx={x}
                  cy={y}
                  r={2.5 / Math.sqrt(view.scale)}
                  fill={night ? '#E54D62' : '#B63245'}
                  stroke="#FFFFFF"
                  strokeWidth={0.8 / Math.sqrt(view.scale)}
                />
              </g>
            );
          })}

        {/* Isometric freight asset icons (pure SVG — zero WebGL required) */}
        <g>
          {assets.map((a) => {
            const [x, y] = project(a.lng, a.lat);
            const selected = Boolean(selectedShipmentId && a.shipmentId === selectedShipmentId);
            const size = selected ? iconSize * 1.28 : iconSize;
            const flip = a.heading > 180 && a.heading < 360 ? -1 : 1;
            return (
              <g
                key={a.id}
                data-hit="1"
                className="cursor-pointer"
                transform={`translate(${x.toFixed(2)}, ${y.toFixed(2)})`}
                onClick={() => onSelectShipment?.(a.shipmentId, a.label, a.mode)}
                onMouseMove={(e) => {
                  const rect = svgRef.current?.getBoundingClientRect();
                  if (!rect) return;
                  setTip({
                    x: e.clientX - rect.left + 12,
                    y: e.clientY - rect.top - 10,
                    title: a.label,
                    sub: `${MODE_DISPLAY_META[a.mode].label}${a.lane ? ` · ${a.lane}` : ''}${a.disrupted ? ' · Alerted' : ''}`,
                  });
                }}
              >
                {(selected || a.disrupted) && (
                  <circle
                    r={size * 0.62}
                    fill="none"
                    stroke={a.disrupted ? (night ? '#E54D62' : '#B63245') : night ? '#509CFF' : '#2E6B9E'}
                    strokeWidth={1.2 / Math.sqrt(view.scale)}
                  />
                )}
                <g transform={`scale(${flip}, 1)`}>
                  <image
                    href={`/icons/freight/${a.mode.toLowerCase()}.svg`}
                    x={-size / 2}
                    y={-size / 2}
                    width={size}
                    height={size}
                  />
                </g>
              </g>
            );
          })}
        </g>
      </svg>

      {/* Hover tooltip */}
      {tip && (
        <div
          className="pointer-events-none absolute z-30 rounded-[6px] border px-2 py-1 text-[11px] font-ui shadow-md max-w-[220px]"
          style={{
            left: Math.min(tip.x, 600),
            top: Math.max(8, tip.y),
            backgroundColor: 'var(--surface-solid)',
            borderColor: 'var(--border)',
            color: 'var(--ink-loud)',
          }}
        >
          <div className="font-semibold truncate">{tip.title}</div>
          {tip.sub && (
            <div className="text-[10px] truncate" style={{ color: 'var(--ink-muted)' }}>
              {tip.sub}
            </div>
          )}
        </div>
      )}

      {/* Subtle status badge explaining fallback mode */}
      <div
        className="pointer-events-none absolute top-3 left-3 z-20 rounded-[5px] border px-2 py-0.5 font-ui text-[10px]"
        style={{
          backgroundColor: 'var(--surface-glass)',
          borderColor: 'var(--border)',
          color: 'var(--ink-muted)',
        }}
        title="Your browser does not expose WebGL2; showing interactive 2D SVG map with all live corridors and freight icons."
      >
        2D SVG mode · WebGL2 unavailable
      </div>
    </div>
  );
}
