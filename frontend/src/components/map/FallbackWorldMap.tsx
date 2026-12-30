'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ThemeMode } from '@/types/panels';
import { getTrajectoryHex } from './globeLighting';
import { isIcdFacility, resolvePortPalette, resolveWarehousePalette } from './hubIcons';
import { orientationForHeading } from './isometricFreightIcons';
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
  completedSegments?: [number, number][][];
  remainingSegments?: [number, number][][];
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
  congestion?: number;
  isActive?: boolean;
  kind: 'port' | 'warehouse';
  facilityType?: string;
  typeDescription?: string;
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
  onFlyToRef?: (fn: (lng: number, lat: number, zoom?: number) => void) => void;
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
  onFlyToRef,
}: FallbackWorldMapProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [landPaths, setLandPaths] = useState<string[]>([]);
  const [view, setView] = useState<{ cx: number; cy: number; scale: number }>({
    cx: project(54, 20)[0],
    cy: project(54, 20)[1],
    scale: 1.35,
  });
  const [drag, setDrag] = useState<{ startX: number; startY: number; cx: number; cy: number } | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; maxX?: number; title: string; sub?: string } | null>(null);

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
    if (!onFlyToRef) return;
    onFlyToRef((lng, lat, zoom) => {
      const [cx, cy] = project(lng, lat);
      const scale = zoom ? Math.max(1, Math.min(8, zoom * 0.72)) : 2.6;
      setView({ cx, cy, scale });
    });
  }, [onFlyToRef]);

  // Adjust view state when external camera props change (React-recommended
  // render-phase adjustment instead of synchronous setState in useEffect).
  const [prevFlyTo, setPrevFlyTo] = useState(flyToLocation);
  if (flyToLocation && flyToLocation !== prevFlyTo) {
    setPrevFlyTo(flyToLocation);
    const [cx, cy] = project(flyToLocation.lng, flyToLocation.lat);
    const scale = flyToLocation.zoom ? Math.max(1, Math.min(8, flyToLocation.zoom * 0.72)) : 2.6;
    setView({ cx, cy, scale });
  }

  const [appliedFocusTarget, setAppliedFocusTarget] = useState<typeof focusTarget>(undefined);
  if (focusTarget !== appliedFocusTarget) {
    if (!focusTarget?.shipmentId) {
      setAppliedFocusTarget(focusTarget);
    } else {
      const asset = assets.find((a) => a.shipmentId === focusTarget.shipmentId);
      if (asset) {
        setAppliedFocusTarget(focusTarget);
        const [cx, cy] = project(asset.lng, asset.lat);
        setView((prev) => ({ cx, cy, scale: Math.max(prev.scale, 3.0) }));
      }
    }
  }

  const [prevZoomOverride, setPrevZoomOverride] = useState(zoomOverride);
  if (zoomOverride && zoomOverride !== prevZoomOverride) {
    setPrevZoomOverride(zoomOverride);
    setView((v) => ({
      ...v,
      scale: Math.max(1, Math.min(10, v.scale * (zoomOverride.delta > 0 ? 1.3 : 1 / 1.3))),
    }));
  }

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
  const routeCasing = night ? 'rgba(8,14,28,0.82)' : 'rgba(255,253,248,0.88)';
  // Scale in inverse view.scale so screen-pixel sizes stay proportional across zooms
  // (slightly tuned down to account for preserveAspectRatio="xMidYMid slice" scaling).
  const inv = 1 / view.scale;
  const zoomT = Math.max(0, Math.min(1, (view.scale - 1) / 7));
  const iconSize = (14 + zoomT * 10.5) * inv;
  // Align hub/freight scale ratio closer to GlobeMap (0.80 -> 0.63 across zoom)
  const hubSize = (10.5 + zoomT * 5.2) * inv;
  const chokeSize = (7.2 + zoomT * 2.2) * inv;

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
          <path key={i} d={d} stroke={gridStroke} strokeWidth={0.6 * inv} fill="none" />
        ))}

        {/* World landmasses */}
        <g>
          {landPaths.map((d, i) => (
            <path
              key={i}
              d={d}
              fill={landFill}
              stroke={landStroke}
              strokeWidth={0.7 * inv}
            />
          ))}
        </g>

        {/* Freight routes (mode-distinct cartography mirroring GlobeMap) */}
        <g>
          {routes.map((r) => {
            const selected = Boolean(selectedShipmentId && r.shipmentId === selectedShipmentId);
            const color = getTrajectoryHex(r.mode, theme, r.disrupted);
            const completedSegs = r.completedSegments ?? [];
            const remainingSegs =
              r.remainingSegments && r.remainingSegments.length > 0 ? r.remainingSegments : r.segments;
            const handleRouteMove = (e: React.MouseEvent<SVGPathElement>) => {
              const rect = svgRef.current?.getBoundingClientRect();
              if (!rect) return;
              setTip({
                x: e.clientX - rect.left + 12,
                y: e.clientY - rect.top - 10,
                maxX: rect.width - 230,
                title: r.label,
                sub: `${MODE_DISPLAY_META[r.mode].label} corridor${r.disrupted ? ' · Alert' : ''}`,
              });
            };
            const baseW = (selected ? 2.8 : 1.75) * inv;
            return (
              <g key={r.id}>
                {/* Completed trailing leg */}
                {completedSegs.map((seg, idx) => {
                  const d = lineToPath(seg);
                  if (!d) return null;
                  return (
                    <path
                      key={`c-${idx}`}
                      d={d}
                      fill="none"
                      stroke={color}
                      strokeWidth={(selected ? 2.0 : 1.3) * inv}
                      strokeOpacity={0.38}
                      strokeDasharray={`${2.2 * inv} ${2.4 * inv}`}
                      strokeLinecap="round"
                    />
                  );
                })}
                {/* Remaining leg with mode-specific styling */}
                {remainingSegs.map((seg, idx) => {
                  const d = lineToPath(seg);
                  if (!d) return null;
                  return (
                    <g key={`r-${idx}`}>
                      {/* Disrupted alert halo or selected halo */}
                      {r.disrupted && !selected && (
                        <path
                          d={d}
                          fill="none"
                          stroke={night ? '#E54D62' : '#B63245'}
                          strokeWidth={5.2 * inv}
                          strokeOpacity={night ? 0.28 : 0.16}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}
                      {selected && (
                        <path
                          d={d}
                          fill="none"
                          stroke={color}
                          strokeWidth={6.5 * inv}
                          strokeOpacity={night ? 0.28 : 0.2}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}
                      {r.mode === 'SEA' && (
                        <path
                          d={d}
                          fill="none"
                          stroke={color}
                          strokeWidth={(selected ? 6.2 : 4.4) * inv}
                          strokeOpacity={night ? 0.16 : 0.13}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}
                      {(r.mode === 'ROAD' || r.mode === 'RAIL') && (
                        <path
                          d={d}
                          fill="none"
                          stroke={routeCasing}
                          strokeWidth={(selected ? 4.8 : 3.2) * inv}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}
                      {/* Primary mode line */}
                      <path
                        d={d}
                        fill="none"
                        stroke={color}
                        strokeWidth={r.mode === 'AIR' ? baseW * 0.85 : baseW}
                        strokeOpacity={selected ? 1 : r.disrupted ? 0.94 : r.mode === 'AIR' ? 0.84 : 0.88}
                        strokeDasharray={r.mode === 'AIR' ? `${3.8 * inv} ${2.8 * inv}` : undefined}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      {/* RAIL crosstie ticks */}
                      {r.mode === 'RAIL' && (
                        <path
                          d={d}
                          fill="none"
                          stroke={color}
                          strokeWidth={(selected ? 5.6 : 4.4) * inv}
                          strokeOpacity={0.68}
                          strokeDasharray={`${1.1 * inv} ${6.2 * inv}`}
                          strokeLinecap="butt"
                        />
                      )}
                      {/* ROAD subtle dashed centerline when zoomed in */}
                      {r.mode === 'ROAD' && view.scale >= 2.1 && (
                        <path
                          d={d}
                          fill="none"
                          stroke={night ? 'rgba(235,245,255,0.45)' : 'rgba(255,255,255,0.72)'}
                          strokeWidth={0.65 * inv}
                          strokeDasharray={`${3 * inv} ${3 * inv}`}
                        />
                      )}
                      {/* Generous invisible hit target */}
                      <path
                        data-hit="1"
                        d={d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={11 * inv}
                        className="cursor-pointer"
                        onClick={() => onSelectShipment?.(r.shipmentId, r.label, r.mode)}
                        onMouseMove={handleRouteMove}
                      />
                    </g>
                  );
                })}
              </g>
            );
          })}
        </g>

        {/* Chokepoints (diamond navigation beacons; labels reveal at regional zoom to prevent global overlap) */}
        {showChokepoints &&
          MAJOR_CHOKEPOINTS.map((c) => {
            const [x, y] = project(c.lng, c.lat);
            const h = chokeSize / 2;
            return (
              <g
                key={c.id}
                data-hit="1"
                className="cursor-pointer"
                transform={`translate(${x.toFixed(2)}, ${y.toFixed(2)})`}
                onMouseMove={(e) => {
                  const rect = svgRef.current?.getBoundingClientRect();
                  if (!rect) return;
                  setTip({
                    x: e.clientX - rect.left + 12,
                    y: e.clientY - rect.top - 10,
                    maxX: rect.width - 230,
                    title: c.name,
                    sub: c.region,
                  });
                }}
              >
                <polygon
                  points={`0,${-h} ${h},0 0,${h} ${-h},0`}
                  fill={night ? '#D4A032' : '#A7531B'}
                  stroke={night ? '#0B142C' : '#FFFFFF'}
                  strokeWidth={1.1 * inv}
                  strokeLinejoin="round"
                />
                <circle r={h * 0.28} fill={night ? '#0B142C' : '#FFFFFF'} />
                {showLabels && view.scale >= 2.2 && (() => {
                  const leftAligned = c.id === 'dover' || c.id === 'hormuz';
                  const dx = leftAligned ? -(h + 4 * inv) : h + 4 * inv;
                  const dy = c.id === 'hormuz' ? -5 * inv : c.id === 'malacca' ? 11 * inv : 2.5 * inv;
                  return (
                    <text
                      x={dx}
                      y={dy}
                      textAnchor={leftAligned ? 'end' : 'start'}
                      fontSize={7.8 * inv}
                      fill={night ? '#E8C675' : '#7C3E12'}
                      stroke={labelHalo}
                      strokeWidth={2 * inv}
                      paintOrder="stroke"
                      className="pointer-events-none select-none font-ui"
                    >
                      {c.name}
                    </text>
                  );
                })()}
              </g>
            );
          })}

        {/* Ports (anchor badge) & warehouses/ICDs (pitched-roof depot badge) */}
        {showPorts &&
          ports.map((p) => {
            const [x, y] = project(p.lng, p.lat);
            const isWh = p.kind === 'warehouse';
            const hs = isWh ? hubSize * 0.94 : hubSize;
            const u = hs / 24;
            const status =
              (p.congestion ?? 0) >= 1.4 ? 'congested' : p.isActive ? 'active' : 'normal';
            const whVariant = isIcdFacility(p.facilityType) ? 'icd' : 'depot';
            const pal = isWh
              ? resolveWarehousePalette(theme, whVariant)
              : resolvePortPalette(theme, status);
            return (
              <g
                key={p.id}
                data-hit="1"
                className="cursor-pointer"
                transform={`translate(${x.toFixed(2)}, ${y.toFixed(2)})`}
                onMouseMove={(e) => {
                  const rect = svgRef.current?.getBoundingClientRect();
                  if (!rect) return;
                  setTip({
                    x: e.clientX - rect.left + 12,
                    y: e.clientY - rect.top - 10,
                    maxX: rect.width - 230,
                    title: p.name,
                    sub: isWh
                      ? p.typeDescription || 'Inland warehouse / depot'
                      : `${p.locode}${(p.congestion ?? 0) > 0 ? ` · Congestion ${(p.congestion ?? 0).toFixed(2)}` : ''}`,
                  });
                }}
              >
                {isWh ? (
                  <g transform={`scale(${u.toFixed(4)})`}>
                    <rect
                      x={-11}
                      y={-11}
                      width={22}
                      height={22}
                      rx={5}
                      fill={pal.bg}
                      stroke={pal.rim}
                      strokeWidth={2.2}
                    />
                    <path
                      d="M-6.8 -0.8L0 -6.4l6.8 5.6v6.5a0.9 0.9 0 0 1-0.9 0.9H-5.9a0.9 0.9 0 0 1-0.9-0.9Z"
                      fill="none"
                      stroke={pal.glyph}
                      strokeWidth={1.8}
                      strokeLinejoin="round"
                    />
                    {whVariant === 'icd' ? (
                      <>
                        <rect x={-4.1} y={0.2} width={3.2} height={4.4} rx={0.5} fill={pal.glyph} />
                        <rect x={0.9} y={0.2} width={3.2} height={4.4} rx={0.5} fill={pal.glyph} />
                        <line x1={-5.2} y1={6.2} x2={5.2} y2={6.2} stroke={pal.glyph} strokeWidth={1.6} strokeLinecap="round" />
                      </>
                    ) : (
                      <rect
                        x={-3.2}
                        y={0.8}
                        width={6.4}
                        height={5.2}
                        rx={0.6}
                        fill="none"
                        stroke={pal.glyph}
                        strokeWidth={1.6}
                      />
                    )}
                  </g>
                ) : (
                  <g transform={`scale(${u.toFixed(4)})`}>
                    {status === 'congested' && (
                      <circle
                        r={13.5}
                        fill={pal.rim}
                        fillOpacity={0.18}
                        stroke={pal.rim}
                        strokeWidth={1.1}
                        strokeOpacity={0.65}
                      />
                    )}
                    <circle r={11} fill={pal.bg} stroke={pal.rim} strokeWidth={2.2} />
                    <circle cx={0} cy={-5.4} r={1.8} fill="none" stroke={pal.glyph} strokeWidth={1.7} />
                    <line x1={0} y1={-3.6} x2={0} y2={6.2} stroke={pal.glyph} strokeWidth={1.9} strokeLinecap="round" />
                    <line x1={-3.6} y1={-1.5} x2={3.6} y2={-1.5} stroke={pal.glyph} strokeWidth={1.7} strokeLinecap="round" />
                    <path
                      d="M-6 2.2c0 3.3 2.7 4.9 6 4.9s6-1.6 6-4.9"
                      fill="none"
                      stroke={pal.glyph}
                      strokeWidth={1.9}
                      strokeLinecap="round"
                    />
                  </g>
                )}
                {showLabels && (isWh ? view.scale >= 2.4 : view.scale >= 1.75) && (
                  <text
                    x={0}
                    y={hs * 0.56 + 7 * inv}
                    textAnchor="middle"
                    fontSize={(isWh ? 6.8 : 7.2) * inv}
                    fontWeight={600}
                    fill={labelFill}
                    stroke={labelHalo}
                    strokeWidth={2 * inv}
                    paintOrder="stroke"
                    className={`pointer-events-none select-none ${isWh && p.locode.length > 6 ? 'font-ui' : 'font-mono'}`}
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
            const r = 10 * inv;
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
                    maxX: rect.width - 230,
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
                  strokeWidth={1.4 * inv}
                />
                <circle
                  cx={x}
                  cy={y}
                  r={3.8 * inv}
                  fill={night ? '#E54D62' : '#B63245'}
                  stroke="#FFFFFF"
                  strokeWidth={1.2 * inv}
                />
              </g>
            );
          })}

        {/* Isometric freight asset icons (pure SVG — zero WebGL required) */}
        <g>
          {assets.map((a) => {
            const [x, y] = project(a.lng, a.lat);
            const selected = Boolean(selectedShipmentId && a.shipmentId === selectedShipmentId);
            const size = selected ? iconSize * 1.24 : iconSize;
            const { facing, svgInnerRotateDeg } = orientationForHeading(a.heading);
            const flip = facing === 'left' ? -1 : 1;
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
                    maxX: rect.width - 230,
                    title: a.label,
                    sub: `${MODE_DISPLAY_META[a.mode].label}${a.lane ? ` · ${a.lane}` : ''}${a.disrupted ? ' · Alerted' : ''}`,
                  });
                }}
              >
                {selected || a.disrupted ? (
                  <circle
                    r={size * 0.66}
                    fill={a.disrupted ? (night ? 'rgba(36,14,22,0.88)' : 'rgba(255,248,248,0.95)') : (night ? 'rgba(13,22,42,0.88)' : 'rgba(255,255,255,0.94)')}
                    stroke={a.disrupted ? (night ? '#E54D62' : '#B63245') : night ? '#509CFF' : '#2E6B9E'}
                    strokeWidth={1.5 * inv}
                  />
                ) : (
                  <circle
                    r={size * 0.56}
                    fill={night ? 'rgba(12,20,38,0.82)' : 'rgba(255,253,248,0.9)'}
                    stroke={night ? getTrajectoryHex(a.mode, theme, false) : 'rgba(42,56,72,0.24)'}
                    strokeWidth={1.1 * inv}
                  />
                )}
                <g transform={`scale(${flip}, 1) rotate(${svgInnerRotateDeg})`}>
                  <image
                    href={`/icons/freight/${a.mode.toLowerCase()}.svg`}
                    x={-size * 0.44}
                    y={-size * 0.44}
                    width={size * 0.88}
                    height={size * 0.88}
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
            left: Math.max(8, Math.min(tip.x, tip.maxX ?? 600)),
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
