import type { ThemeMode } from '@/types/panels';
import { getTrajectoryHex } from './globeLighting';
import type { TransportModeKey } from './globeMath';

export type FreightIconKey =
  | 'SEA'
  | 'AIR'
  | 'ROAD'
  | 'RAIL'
  | 'SEA_DISRUPTED'
  | 'AIR_DISRUPTED'
  | 'ROAD_DISRUPTED'
  | 'RAIL_DISRUPTED';

export const FREIGHT_ICON_KEYS: readonly FreightIconKey[] = [
  'SEA',
  'AIR',
  'ROAD',
  'RAIL',
  'SEA_DISRUPTED',
  'AIR_DISRUPTED',
  'ROAD_DISRUPTED',
  'RAIL_DISRUPTED',
] as const;

export const ICON_VIEWBOX_SIZE = 64;
export const ICON_ATLAS_CELL_SIZE = 128; // 2x high-DPI rasterization for razor-sharp rendering

interface IconGeometrySpec {
  /** Primary filled top-down silhouette paths (pointing North / 0°, centered at 32,32). */
  fills: readonly string[];
  /** Secondary subtle interior accent / detail lines drawn on top of the silhouette. */
  detailStrokes: readonly string[];
  /** Optional subtle exterior accent strokes (e.g., bow cutwater wake). */
  accentStrokes?: readonly string[];
}

/**
 * Minimal architectural top-down silhouettes in a 64×64 coordinate system (nose/bow pointing North).
 * All geometry sits strictly within radius ~23 from (32, 32) so nothing clips under 360° rotation.
 */
export const FREIGHT_ICON_GEOMETRY: Record<TransportModeKey, IconGeometrySpec> = {
  SEA: {
    fills: [
      // Sleek pointed cargo container vessel hull
      'M32 12.2 C36.9 17.2 38.8 22.8 38.8 28.4 L38.8 45.2 C38.8 47.6 37.5 49.2 35.2 49.5 L28.8 49.5 C26.5 49.2 25.2 47.6 25.2 45.2 L25.2 28.4 C25.2 22.8 27.1 17.2 32 12.2 Z',
    ],
    detailStrokes: [
      // Deck container bay lines & bridge block
      'M27.6 25.2 H36.4',
      'M27.2 30.8 H36.8',
      'M27.2 36.4 H36.8',
      'M27.8 42.2 H36.2 V46.1 H27.8 Z',
    ],
    accentStrokes: [
      // Subtle bow cutwater wake chevron
      'M27.2 13.6 L32 8.8 L36.8 13.6',
    ],
  },
  AIR: {
    fills: [
      // Swept-wing cargo aircraft silhouette pointing North (0°)
      'M32 11.4 C33.7 11.4 34.6 13.4 34.6 17.2 L34.6 25.6 L50.8 35.2 L50.8 38.8 L34.6 32.9 L34.4 42.6 L40.2 46.9 L40.2 49.6 L32 46.7 L23.8 49.6 L23.8 46.9 L29.6 42.6 L29.4 32.9 L13.2 38.8 L13.2 35.2 L29.4 25.6 L29.4 17.2 C29.4 13.4 30.3 11.4 32 11.4 Z',
    ],
    detailStrokes: [
      // Subtle fuselage spine & cockpit windshield bar
      'M30.5 16.2 Q32 15.1 33.5 16.2',
      'M32 22 V41.2',
    ],
  },
  ROAD: {
    fills: [
      // Tractor cab (Class-8 semi-truck front unit)
      'M27.2 15.8 C27.2 13.2 28.8 12 32 12 C35.2 12 36.8 13.2 36.8 15.8 L36.8 23.2 L27.2 23.2 Z',
      // Fifth-wheel coupling neck
      'M29.8 23.2 H34.2 V25.8 H29.8 Z',
      // Crisp 53ft rectangular trailer
      'M25.4 25.8 H38.6 V48.8 C38.6 49.8 37.9 50.5 36.9 50.5 H27.1 C26.1 50.5 25.4 49.8 25.4 48.8 Z',
    ],
    detailStrokes: [
      // Cab windshield crease
      'M28.6 15.8 Q32 14.5 35.4 15.8',
      // Trailer architectural roof panel lines
      'M28.2 32.2 H35.8',
      'M28.2 44.2 H35.8',
    ],
  },
  RAIL: {
    fills: [
      // Lead freight locomotive
      'M27.4 12.6 C27.4 11.6 28.6 11 32 11 C35.4 11 36.6 11.6 36.6 12.6 L36.6 29.2 L27.4 29.2 Z',
      // Heavy knuckle coupler bar
      'M30.4 29.2 H33.6 V32.2 H30.4 Z',
      // Coupled freight railcar
      'M27.4 32.2 H36.6 V49.4 C36.6 50.2 35.9 50.8 35.1 50.8 H28.9 C28.1 50.8 27.4 50.2 27.4 49.4 Z',
    ],
    detailStrokes: [
      // Locomotive windshield & roof vent hatches
      'M28.8 14.8 H35.2',
      'M28.8 20.6 H35.2',
      // Bogie / axle lines
      'M25.8 25.6 H38.2',
      'M25.8 35.8 H38.2',
      'M25.8 46.2 H38.2',
    ],
    accentStrokes: [
      // Crisp outer bogie flange ticks
      'M25.2 17.8 V21.2',
      'M38.8 17.8 V21.2',
      'M25.2 39.2 V43.2',
      'M38.8 39.2 V43.2',
    ],
  },
};

function parseIconKey(key: FreightIconKey): { mode: TransportModeKey; disrupted: boolean } {
  if (key.endsWith('_DISRUPTED')) {
    return { mode: key.replace('_DISRUPTED', '') as TransportModeKey, disrupted: true };
  }
  return { mode: key as TransportModeKey, disrupted: false };
}

export function getFreightIconKey(mode: TransportModeKey, disrupted = false): FreightIconKey {
  if (disrupted) {
    return `${mode}_DISRUPTED` as FreightIconKey;
  }
  return mode;
}

function getDiscThemeColors(mode: TransportModeKey, theme: ThemeMode, disrupted: boolean) {
  const accent = getTrajectoryHex(mode, theme, disrupted);
  if (theme === 'night') {
    return {
      accent,
      outerHalo: 'rgba(12, 16, 33, 0.72)',
      ringStroke: accent,
      discFill: '#0E1730',
      discGlow: `${accent}38`,
      silhouetteFill: '#F8FAFC',
      detailStroke: '#0E1730',
      accentStroke: `${accent}CC`,
    };
  }
  return {
    accent,
    outerHalo: 'rgba(28, 27, 24, 0.24)',
    ringStroke: '#FFFFFF',
    discFill: accent,
    discGlow: 'rgba(255, 255, 255, 0.16)',
    silhouetteFill: '#FCFBF8',
    detailStroke: accent,
    accentStroke: 'rgba(255, 255, 255, 0.78)',
  };
}

/**
 * Generates a crisp standalone 64×64 SVG string for a multimodal freight icon.
 */
export function getFreightIconSvg(
  mode: TransportModeKey,
  theme: ThemeMode,
  disrupted = false
): string {
  const spec = FREIGHT_ICON_GEOMETRY[mode];
  const c = getDiscThemeColors(mode, theme, disrupted);

  const accentPaths = (spec.accentStrokes ?? [])
    .map(
      (d) =>
        `<path d="${d}" fill="none" stroke="${c.accentStroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`
    )
    .join('');

  const fillPaths = spec.fills
    .map((d) => `<path d="${d}" fill="${c.silhouetteFill}"/>`)
    .join('');

  const detailPaths = spec.detailStrokes
    .map(
      (d) =>
        `<path d="${d}" fill="none" stroke="${c.detailStroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`
    )
    .join('');

  const innerRing =
    theme === 'night'
      ? `<circle cx="32" cy="32" r="24" fill="${c.discGlow}" stroke="${c.ringStroke}" stroke-width="2.6"/>`
      : `<circle cx="32" cy="32" r="25.5" fill="none" stroke="${c.outerHalo}" stroke-width="1.4"/><circle cx="32" cy="32" r="24" fill="${c.discFill}" stroke="${c.ringStroke}" stroke-width="2.8"/>`;

  const nightBase =
    theme === 'night'
      ? `<circle cx="32" cy="32" r="27" fill="none" stroke="${c.outerHalo}" stroke-width="2.2"/><circle cx="32" cy="32" r="24" fill="${c.discFill}"/>`
      : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">${nightBase}${innerRing}${accentPaths}${fillPaths}${detailPaths}</svg>`;
}

/**
 * Generates an RFC-safe `data:image/svg+xml` URI for a crisp 64×64 multimodal icon.
 */
export function getFreightIconDataUri(
  mode: TransportModeKey,
  theme: ThemeMode,
  disrupted = false
): string {
  const svg = getFreightIconSvg(mode, theme, disrupted);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Returns all 4 primary SVG data-URIs (plus disrupted variants) themed for Light or Night mode.
 */
export function getFreightIconsForTheme(theme: ThemeMode): Record<FreightIconKey, string> {
  return {
    SEA: getFreightIconDataUri('SEA', theme, false),
    AIR: getFreightIconDataUri('AIR', theme, false),
    ROAD: getFreightIconDataUri('ROAD', theme, false),
    RAIL: getFreightIconDataUri('RAIL', theme, false),
    SEA_DISRUPTED: getFreightIconDataUri('SEA', theme, true),
    AIR_DISRUPTED: getFreightIconDataUri('AIR', theme, true),
    ROAD_DISRUPTED: getFreightIconDataUri('ROAD', theme, true),
    RAIL_DISRUPTED: getFreightIconDataUri('RAIL', theme, true),
  };
}

function drawIconToContext(
  ctx: CanvasRenderingContext2D,
  mode: TransportModeKey,
  theme: ThemeMode,
  disrupted: boolean,
  x: number,
  y: number,
  sizePx: number
): void {
  const spec = FREIGHT_ICON_GEOMETRY[mode];
  const c = getDiscThemeColors(mode, theme, disrupted);
  const scale = sizePx / ICON_VIEWBOX_SIZE;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  // Subtle dark outer separator in night mode, charcoal hairline in light mode
  if (theme === 'night') {
    ctx.beginPath();
    ctx.arc(32, 32, 27, 0, Math.PI * 2);
    ctx.strokeStyle = c.outerHalo;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(32, 32, 24, 0, Math.PI * 2);
    ctx.fillStyle = c.discFill;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(32, 32, 24, 0, Math.PI * 2);
    ctx.fillStyle = c.discGlow;
    ctx.fill();
    ctx.strokeStyle = c.ringStroke;
    ctx.lineWidth = 2.6;
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(32, 32, 25.5, 0, Math.PI * 2);
    ctx.strokeStyle = c.outerHalo;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(32, 32, 24, 0, Math.PI * 2);
    ctx.fillStyle = c.discFill;
    ctx.fill();
    ctx.strokeStyle = c.ringStroke;
    ctx.lineWidth = 2.8;
    ctx.stroke();
  }

  // Subtle exterior accent strokes (bow cutwater wake, rail bogie flanges)
  if (spec.accentStrokes && spec.accentStrokes.length > 0) {
    ctx.strokeStyle = c.accentStroke;
    ctx.lineWidth = 1.7;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const d of spec.accentStrokes) {
      ctx.stroke(new Path2D(d));
    }
  }

  // Primary crisp silhouette
  ctx.fillStyle = c.silhouetteFill;
  for (const d of spec.fills) {
    ctx.fill(new Path2D(d));
  }

  // Interior architectural details (container bays, windshield, bogies)
  ctx.strokeStyle = c.detailStroke;
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const d of spec.detailStrokes) {
    ctx.stroke(new Path2D(d));
  }

  ctx.restore();
}

export interface FreightIconMappingEntry {
  x: number;
  y: number;
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
  mask: boolean;
}

export type FreightIconMapping = Record<string, FreightIconMappingEntry>;

export interface FreightIconAtlas {
  atlas: HTMLCanvasElement;
  mapping: FreightIconMapping;
  cellSize: number;
  dataUris: Record<FreightIconKey, string>;
}

/**
 * Synchronously builds a high-DPI offscreen canvas sprite atlas (1024×128, 8 cells of 128×128)
 * rendered from the exact SVG path geometry so deck.gl IconLayer renders on frame 1 with zero
 * async SVG decoding flashes or WebGL texture races.
 */
export function buildFreightIconAtlas(theme: ThemeMode): FreightIconAtlas | null {
  if (typeof document === 'undefined' || typeof Path2D === 'undefined') {
    return null;
  }

  const cellSize = ICON_ATLAS_CELL_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = cellSize * FREIGHT_ICON_KEYS.length;
  canvas.height = cellSize;

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const mapping: FreightIconMapping = {};
  FREIGHT_ICON_KEYS.forEach((key, idx) => {
    const { mode, disrupted } = parseIconKey(key);
    const x = idx * cellSize;
    drawIconToContext(ctx, mode, theme, disrupted, x, 0, cellSize);
    mapping[key] = {
      x,
      y: 0,
      width: cellSize,
      height: cellSize,
      anchorX: cellSize / 2,
      anchorY: cellSize / 2,
      mask: false,
    };
  });

  return {
    atlas: canvas,
    mapping,
    cellSize,
    dataUris: getFreightIconsForTheme(theme),
  };
}

/**
 * Draws a rotated crisp multimodal vehicle icon directly onto a 2D canvas (for orthographic fallback).
 */
export function drawFreightIconOnCanvas(
  ctx: CanvasRenderingContext2D,
  mode: TransportModeKey,
  cx: number,
  cy: number,
  sizePx: number,
  headingDeg: number,
  theme: ThemeMode,
  disrupted = false
): void {
  if (typeof Path2D === 'undefined') {
    const accent = getTrajectoryHex(mode, theme, disrupted);
    ctx.save();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(cx, cy, sizePx * 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((headingDeg * Math.PI) / 180);
  drawIconToContext(ctx, mode, theme, disrupted, -sizePx / 2, -sizePx / 2, sizePx);
  ctx.restore();
}
