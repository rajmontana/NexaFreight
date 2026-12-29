'use client';

import React, { useMemo } from 'react';
import type { RouteFeatureCollection, Leg } from '@/lib/nexafreight/types';
import { ProvenanceChip } from './ProvenanceBadge';
import { Compass, CheckCircle2 } from 'lucide-react';

interface RouteMiniMapProps {
  routeData: RouteFeatureCollection | null;
  origin?: string | null;
  destination?: string | null;
  status?: string | null;
  legs?: Leg[];
  className?: string;
}

const KNOWN_PORT_COORDS: Record<string, [number, number]> = {
  INNSA: [72.95, 18.95],
  INBOM: [72.87, 19.07],
  INMAA: [80.3, 13.08],
  INCOK: [76.27, 9.96],
  AEJEA: [55.06, 25.01],
  AEDXB: [55.36, 25.25],
  SGSIN: [103.85, 1.29],
  NLRTM: [4.48, 51.92],
  CNSHA: [121.47, 31.23],
  CNYTN: [114.28, 22.58],
  USLAX: [-118.24, 33.74],
  USLGB: [-118.2, 33.77],
  USNYC: [-74.0, 40.71],
  DEHAM: [9.99, 53.55],
  BEANT: [4.4, 51.22],
  LKCMB: [79.86, 6.93],
  MYPKG: [101.4, 3.0],
};

export default function RouteMiniMap({
  routeData,
  origin = 'ORIGIN',
  destination = 'DEST',
  status = 'ACTIVE',
  legs = [],
  className = '',
}: RouteMiniMapProps) {
  const isDelivered = status?.toUpperCase() === 'DELIVERED';
  const primaryMode = String(legs[0]?.mode || 'SEA').toUpperCase();
  const isAir = primaryMode === 'AIR' || primaryMode === 'FLIGHT';

  const { pathD, originPt, destPt, midPt, movingEast } = useMemo(() => {
    let coords: [number, number][] = [];

    if (routeData && routeData.features) {
      for (const feat of routeData.features) {
        if (!feat.geometry) continue;
        if (feat.geometry.type === 'LineString') {
          coords.push(...(feat.geometry.coordinates as [number, number][]));
        } else if (feat.geometry.type === 'MultiLineString') {
          for (const line of feat.geometry.coordinates as [number, number][][]) {
            coords.push(...line);
          }
        }
      }
    }

    if (coords.length < 2) {
      const origKey = (origin || 'ORIGIN').toUpperCase();
      const destKey = (destination || 'DEST').toUpperCase();
      const p1 = KNOWN_PORT_COORDS[origKey] || [-74.0, 40.71];
      const p2 = KNOWN_PORT_COORDS[destKey] || [4.48, 51.92];

      const steps = 24;
      coords = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const lon = p1[0] + (p2[0] - p1[0]) * t;
        const baseLat = p1[1] + (p2[1] - p1[1]) * t;
        const arcElev = Math.sin(t * Math.PI) * 6.5;
        coords.push([lon, baseLat + arcElev]);
      }
    }

    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;

    for (const [lon, lat] of coords) {
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }

    const W = 640;
    const H = 240;
    const padX = 76;
    const padY = 44;

    let lonSpan = Math.max(12, maxLon - minLon);
    let latSpan = Math.max(8, maxLat - minLat);

    const centerLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
    const cosLat = Math.max(0.3, Math.cos(centerLatRad));
    const effectiveLatSpan = latSpan / cosLat;
    const targetAspect = (W - padX * 2) / (H - padY * 2);

    if (lonSpan / effectiveLatSpan > targetAspect) {
      latSpan = (lonSpan / targetAspect) * cosLat;
    } else {
      lonSpan = effectiveLatSpan * targetAspect;
    }

    const midLon = (minLon + maxLon) / 2;
    const midLat = (minLat + maxLat) / 2;

    const adjustedMinLon = midLon - lonSpan * 0.6;
    const adjustedMaxLon = midLon + lonSpan * 0.6;
    const adjustedMinLat = midLat - latSpan * 0.6;
    const adjustedMaxLat = midLat + latSpan * 0.6;

    const project = ([lon, lat]: [number, number]): [number, number] => {
      const x =
        ((lon - adjustedMinLon) / (adjustedMaxLon - adjustedMinLon)) * (W - padX * 2) + padX;
      const y =
        H -
        (((lat - adjustedMinLat) / (adjustedMaxLat - adjustedMinLat)) * (H - padY * 2) + padY);
      return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
    };

    const projectedPoints = coords.map(project);

    let d = '';
    if (projectedPoints.length > 0) {
      d = `M ${projectedPoints[0][0]} ${projectedPoints[0][1]}`;
      for (let i = 1; i < projectedPoints.length; i++) {
        d += ` L ${projectedPoints[i][0]} ${projectedPoints[i][1]}`;
      }
    }

    const pFirst = projectedPoints[0] || [80, 140];
    const pLast = projectedPoints[projectedPoints.length - 1] || [540, 100];
    const pMid = projectedPoints[Math.floor(projectedPoints.length / 2)] || [310, 120];

    return {
      pathD: d,
      originPt: pFirst,
      destPt: pLast,
      midPt: pMid,
      movingEast: pLast[0] >= pFirst[0],
    };
  }, [routeData, origin, destination]);

  return (
    <div
      className={`rounded-[4px] border relative overflow-hidden select-none drafting-brackets ${className}`}
      style={{
        backgroundColor: 'var(--surface-solid)',
        borderColor: 'var(--border)',
      }}
      aria-label="Multimodal Route Trajectory Map"
    >
      <style>{`
        @keyframes nexaLaneFlowPulse {
          from { stroke-dashoffset: 24; }
          to { stroke-dashoffset: 0; }
        }
        .nexa-route-flow {
          animation: nexaLaneFlowPulse 1.8s linear infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .nexa-route-flow {
            animation: none !important;
          }
        }
      `}</style>

      {/* Technical Header Strip */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b text-[12px] font-ui"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border)',
        }}
      >
        <div className="flex items-center gap-2">
          <Compass className="w-3.5 h-3.5" style={{ color: 'var(--accent-primary)' }} />
          <span className="font-display font-semibold" style={{ color: 'var(--ink-loud)' }}>
            Route trajectory
          </span>
          <span className="font-mono text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            {origin} → {destination}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <ProvenanceChip provenance={routeData ? 'CALIBRATED' : 'DERIVED'} size="xs" />
          <span
            className="px-2 py-0.5 rounded-full border font-ui text-[10.5px]"
            style={{
              borderColor: 'var(--border)',
              backgroundColor: 'var(--surface-solid)',
              color: 'var(--ink-muted)',
            }}
          >
            WGS-84
          </span>
        </div>
      </div>

      {/* SVG Projection Canvas */}
      <div
        className="relative w-full h-[210px] flex items-center justify-center overflow-hidden"
        style={{ backgroundColor: 'var(--surface-solid)' }}
      >
        <svg
          viewBox="0 0 640 240"
          className="w-full h-full"
          preserveAspectRatio="xMidYMid meet"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Graticule Grid Lines */}
          <g
            stroke="var(--ink-loud)"
            strokeWidth="0.6"
            strokeDasharray="3 6"
            opacity="0.14"
          >
            <line x1="0" y1="40" x2="640" y2="40" />
            <line x1="0" y1="80" x2="640" y2="80" />
            <line x1="0" y1="120" x2="640" y2="120" />
            <line x1="0" y1="160" x2="640" y2="160" />
            <line x1="0" y1="200" x2="640" y2="200" />
            <line x1="100" y1="0" x2="100" y2="240" />
            <line x1="200" y1="0" x2="200" y2="240" />
            <line x1="320" y1="0" x2="320" y2="240" />
            <line x1="440" y1="0" x2="440" y2="240" />
            <line x1="560" y1="0" x2="560" y2="240" />
          </g>

          {/* Underlay halo path */}
          <path
            d={pathD}
            fill="none"
            stroke={isAir ? 'var(--accent-ochre)' : 'var(--accent-primary)'}
            strokeWidth="5"
            strokeOpacity="0.16"
            strokeLinecap="round"
          />

          {/* Primary Route Track */}
          <path
            d={pathD}
            fill="none"
            stroke={isAir ? 'var(--accent-ochre)' : 'var(--accent-primary)'}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={isAir ? '6 4' : undefined}
          />

          {/* Animated Transit Pulse */}
          {!isDelivered && (
            <path
              d={pathD}
              fill="none"
              stroke="var(--surface-solid)"
              strokeWidth="1.5"
              strokeDasharray="5 7"
              className="nexa-route-flow"
              opacity="0.88"
            />
          )}

          {/* Active Transit Marker */}
          {!isDelivered && (
            <g transform={`translate(${midPt[0]}, ${midPt[1]})`}>
              <circle
                cx="0"
                cy="0"
                r="16"
                stroke={isAir ? 'var(--accent-ochre)' : 'var(--accent-primary)'}
                strokeWidth="1"
                strokeDasharray="3 3"
                opacity="0.4"
              />
              <circle
                cx="0"
                cy="0"
                r="10"
                fill="var(--surface-solid)"
                stroke={isAir ? 'var(--accent-ochre)' : 'var(--accent-primary)'}
                strokeWidth="1.5"
              />

              {isAir ? (
                <path
                  d="M 0 -5.5 L 1.6 -1.2 L 5.5 0.6 L 5.5 2.0 L 1.5 1.1 L 1.2 4.0 L 2.8 5.2 L 2.8 6.0 L 0 5.1 L -2.8 6.0 L -2.8 5.2 L -1.2 4.0 L -1.5 1.1 L -5.5 2.0 L -5.5 0.6 L -1.6 -1.2 Z"
                  fill="var(--accent-ochre)"
                  transform={movingEast ? 'rotate(90)' : 'rotate(-90)'}
                />
              ) : (
                <g transform="translate(-5, -5.5)">
                  <path
                    d="M5 1.2 C4.6 2.0 3.2 3.2 3.2 4.2 V9.2 C3.2 9.8 3.8 10.2 5 10.2 C6.2 10.2 6.8 9.8 6.8 9.2 V4.2 C6.8 3.2 5.4 2.0 5 1.2 Z"
                    fill="var(--accent-primary)"
                  />
                  <polygon points="5,1.8 4.4,2.8 5.6,2.8" fill="var(--surface-solid)" />
                  <rect x="3.8" y="4.2" width="2.4" height="1.2" rx="0.2" fill="var(--surface-solid)" />
                  <rect x="3.8" y="6.4" width="2.4" height="1.2" rx="0.2" fill="var(--surface-solid)" />
                </g>
              )}

              {/* Callout Badge */}
              <g transform="translate(-40, -32)">
                <rect
                  x="0"
                  y="0"
                  width="80"
                  height="18"
                  fill="var(--surface-solid)"
                  stroke={isAir ? 'var(--accent-ochre)' : 'var(--accent-primary)'}
                  strokeWidth="1"
                  rx="2"
                />
                <text
                  x="40"
                  y="12"
                  textAnchor="middle"
                  fill={isAir ? 'var(--accent-ochre)' : 'var(--accent-primary)'}
                  fontFamily="var(--font-mono)"
                  fontSize="9.5"
                  fontWeight="700"
                  letterSpacing="0.04em"
                >
                  IN TRANSIT
                </text>
                <line
                  x1="40"
                  y1="18"
                  x2="40"
                  y2="22"
                  stroke={isAir ? 'var(--accent-ochre)' : 'var(--accent-primary)'}
                  strokeWidth="1"
                />
              </g>
            </g>
          )}

          {/* Origin Port Node */}
          <g transform={`translate(${originPt[0]}, ${originPt[1]})`}>
            <circle
              cx="0"
              cy="0"
              r="5.5"
              fill="var(--ink-loud)"
              stroke="var(--surface-solid)"
              strokeWidth="1.5"
            />
            <circle cx="0" cy="0" r="9" stroke="var(--ink-loud)" strokeWidth="0.8" opacity="0.32" />
            <g transform={movingEast ? 'translate(-12, 0)' : 'translate(14, 0)'}>
              <text
                x="0"
                y="4"
                textAnchor={movingEast ? 'end' : 'start'}
                fill="var(--ink-loud)"
                fontFamily="var(--font-mono)"
                fontSize="11"
                fontWeight="700"
              >
                {origin}
              </text>
              <text
                x="0"
                y="16"
                textAnchor={movingEast ? 'end' : 'start'}
                fill="var(--ink-muted)"
                fontFamily="var(--font-mono)"
                fontSize="9"
                letterSpacing="0.04em"
              >
                ORIGIN
              </text>
            </g>
          </g>

          {/* Destination Port Node */}
          <g transform={`translate(${destPt[0]}, ${destPt[1]})`}>
            <circle
              cx="0"
              cy="0"
              r="6"
              fill={isDelivered ? 'var(--status-jade)' : 'var(--accent-primary)'}
              stroke="var(--surface-solid)"
              strokeWidth="1.5"
            />
            <circle
              cx="0"
              cy="0"
              r="10"
              stroke={isDelivered ? 'var(--status-jade)' : 'var(--accent-primary)'}
              strokeWidth="0.8"
              opacity="0.4"
            />
            <g transform={movingEast ? 'translate(14, 0)' : 'translate(-12, 0)'}>
              <text
                x="0"
                y="4"
                textAnchor={movingEast ? 'start' : 'end'}
                fill={isDelivered ? 'var(--status-jade)' : 'var(--accent-primary)'}
                fontFamily="var(--font-mono)"
                fontSize="11"
                fontWeight="700"
              >
                {destination}
              </text>
              <text
                x="0"
                y="16"
                textAnchor={movingEast ? 'start' : 'end'}
                fill={isDelivered ? 'var(--status-jade)' : 'var(--ink-muted)'}
                fontFamily="var(--font-mono)"
                fontSize="9"
                fontWeight={isDelivered ? '600' : '400'}
                letterSpacing="0.04em"
              >
                {isDelivered ? 'DELIVERED · FINAL' : 'FINAL DESTINATION'}
              </text>
            </g>
          </g>

          {/* Drafting Corner Registration Marks */}
          <g stroke="var(--border-strong)" strokeWidth="1.1">
            <path d="M 12 12 L 22 12 M 12 12 L 12 22" />
            <path d="M 628 12 L 618 12 M 628 12 L 628 22" />
            <path d="M 12 228 L 22 228 M 12 228 L 12 218" />
            <path d="M 628 228 L 618 228 M 628 228 L 628 218" />
          </g>
        </svg>

        {/* Legend Overlay Strip */}
        <div
          className="absolute bottom-2 left-3 flex items-center gap-3 px-2.5 py-1 rounded-[6px] border text-[10.5px] font-ui"
          style={{
            backgroundColor: 'var(--surface-glass)',
            borderColor: 'var(--border)',
            color: 'var(--ink-muted)',
            backdropFilter: 'blur(8px)',
          }}
        >
          <div className="flex items-center gap-1.5">
            <span
              className="w-3 h-0.5"
              style={{
                backgroundColor: isAir ? 'var(--accent-ochre)' : 'var(--accent-primary)',
              }}
            />
            <span>Active great circle</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: 'var(--ink-loud)' }}
            />
            <span>Port node</span>
          </div>
          {legs.length > 0 && <span>{legs.length} leg{legs.length === 1 ? '' : 's'}</span>}
          {isDelivered && (
            <div
              className="flex items-center gap-1 font-medium"
              style={{ color: 'var(--status-jade)' }}
            >
              <CheckCircle2 className="w-3 h-3" />
              <span>Delivered</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
