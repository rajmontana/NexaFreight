import type { ThemeMode } from '@/types/panels';
import { getTrajectoryHex } from './globeLighting';
import type { TransportModeKey } from './globeMath';

export type PortIconStatus = 'normal' | 'active' | 'congested';
export type WarehouseIconStatus = 'depot' | 'icd';

export const HUB_ICON_IDS = {
  portNormal: 'nf-hub-port-normal',
  portActive: 'nf-hub-port-active',
  portCongested: 'nf-hub-port-congested',
  warehouseDepot: 'nf-hub-warehouse-depot',
  warehouseIcd: 'nf-hub-warehouse-icd',
  chokepoint: 'nf-hub-chokepoint',
  routeArrow: 'nf-route-arrow',
} as const;

export function routeArrowIconId(mode: TransportModeKey, disrupted = false): string {
  return disrupted ? 'nf-route-arrow-DISRUPTED' : `nf-route-arrow-${mode}`;
}

export function portIconId(status: PortIconStatus): string {
  switch (status) {
    case 'congested':
      return HUB_ICON_IDS.portCongested;
    case 'active':
      return HUB_ICON_IDS.portActive;
    default:
      return HUB_ICON_IDS.portNormal;
  }
}

export function isIcdFacility(facilityType?: string): boolean {
  const norm = String(facilityType ?? '').toUpperCase();
  return (
    norm.includes('INLAND_CONTAINER_DEPOT') ||
    norm.includes('ICD') ||
    norm.includes('RAIL') ||
    norm.includes('INTERMODAL')
  );
}

export function warehouseIconId(facilityType?: string): string {
  return isIcdFacility(facilityType)
    ? HUB_ICON_IDS.warehouseIcd
    : HUB_ICON_IDS.warehouseDepot;
}

export function resolvePortPalette(
  theme: ThemeMode,
  status: PortIconStatus
): { accent: string; bg: string; rim: string; glyph: string } {
  const night = theme === 'night';
  if (status === 'congested') {
    const accent = night ? '#E54D62' : '#B63245';
    return {
      accent,
      bg: night ? '#2C1119' : '#FFF5F6',
      rim: accent,
      glyph: night ? '#FF9AA8' : '#B63245',
    };
  }
  if (status === 'active') {
    const accent = night ? '#509CFF' : '#2E6B9E';
    return {
      accent,
      bg: night ? '#0E1C36' : '#FFFFFF',
      rim: accent,
      glyph: night ? '#8CC0FF' : '#1E4F7A',
    };
  }
  const accent = night ? '#7C8BA1' : '#69685F';
  return {
    accent,
    bg: night ? '#121A2B' : '#FAF9F5',
    rim: night ? '#5B6A82' : '#8A897F',
    glyph: night ? '#A4B2C6' : '#58574F',
  };
}

export function resolveWarehousePalette(
  theme: ThemeMode,
  variant: WarehouseIconStatus
): { accent: string; bg: string; rim: string; glyph: string } {
  const night = theme === 'night';
  if (variant === 'icd') {
    const accent = night ? '#E09A48' : '#A7531B';
    return {
      accent,
      bg: night ? '#261A10' : '#FFF8F1',
      rim: accent,
      glyph: night ? '#F2BE7D' : '#8F4414',
    };
  }
  const accent = night ? '#9B8EE0' : '#5F509D';
  return {
    accent,
    bg: night ? '#19162D' : '#F8F6FC',
    rim: accent,
    glyph: night ? '#BFB4F0' : '#4E4086',
  };
}

/**
 * Generates a crisp 48×48 circular harbor/anchor SVG mark for maritime ports.
 */
export function buildPortIconSvg(theme: ThemeMode, status: PortIconStatus): string {
  const { bg, rim, glyph } = resolvePortPalette(theme, status);
  const pulseRing =
    status === 'congested'
      ? `<circle cx="24" cy="24" r="22.5" fill="${rim}" fill-opacity="0.16" stroke="${rim}" stroke-width="1.4" stroke-opacity="0.65"/>`
      : '';
  // Clean geometric maritime anchor centered inside 48x48 badge
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">` +
    pulseRing +
    `<circle cx="24" cy="24" r="18.5" fill="${bg}" stroke="${rim}" stroke-width="2.8"/>` +
    `<circle cx="24" cy="14.5" r="2.7" fill="none" stroke="${glyph}" stroke-width="2.6"/>` +
    `<line x1="24" y1="17.2" x2="24" y2="33.5" stroke="${glyph}" stroke-width="2.8" stroke-linecap="round"/>` +
    `<line x1="18.5" y1="21.2" x2="29.5" y2="21.2" stroke="${glyph}" stroke-width="2.6" stroke-linecap="round"/>` +
    `<path d="M14.5 26.8c0 5.4 4.2 8.2 9.5 8.2s9.5-2.8 9.5-8.2" fill="none" stroke="${glyph}" stroke-width="2.8" stroke-linecap="round"/>` +
    `<polyline points="12.6,29.2 14.5,26.2 17.2,28.5" fill="none" stroke="${glyph}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<polyline points="35.4,29.2 33.5,26.2 30.8,28.5" fill="none" stroke="${glyph}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`
  );
}

/**
 * Generates a crisp 48×48 rounded-square pitched-roof depot SVG mark for inland
 * warehouses, distribution centers, and rail intermodal terminals (ICD).
 */
export function buildWarehouseIconSvg(
  theme: ThemeMode,
  variant: WarehouseIconStatus = 'depot'
): string {
  const { bg, rim, glyph } = resolveWarehousePalette(theme, variant);
  // Distinct square silhouette with subtle pitched roof & loading bay
  const roofDetail =
    variant === 'icd'
      ? `<line x1="16.5" y1="34" x2="31.5" y2="34" stroke="${glyph}" stroke-width="2.2" stroke-linecap="round"/>` +
        `<rect x="18" y="23.5" width="5" height="7" rx="0.8" fill="${glyph}"/>` +
        `<rect x="25" y="23.5" width="5" height="7" rx="0.8" fill="${glyph}"/>`
      : `<rect x="18.5" y="24.5" width="11" height="9" rx="1" fill="none" stroke="${glyph}" stroke-width="2.2"/>` +
        `<line x1="19" y1="28.5" x2="29" y2="28.5" stroke="${glyph}" stroke-width="1.8"/>` +
        `<line x1="19" y1="31.5" x2="29" y2="31.5" stroke="${glyph}" stroke-width="1.8"/>`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">` +
    `<rect x="6" y="6" width="36" height="36" rx="8.5" fill="${bg}" stroke="${rim}" stroke-width="2.8"/>` +
    `<path d="M13 22.8L24 14l11 8.8v10.7a1.5 1.5 0 0 1-1.5 1.5h-19A1.5 1.5 0 0 1 13 33.5Z" fill="none" stroke="${glyph}" stroke-width="2.5" stroke-linejoin="round"/>` +
    roofDetail +
    `</svg>`
  );
}

/**
 * Generates a subtle 32×32 diamond navigation beacon SVG for strategic maritime chokepoints.
 */
export function buildChokepointIconSvg(theme: ThemeMode): string {
  const night = theme === 'night';
  const fill = night ? '#D4A032' : '#A7531B';
  const stroke = night ? '#091021' : '#FFFFFF';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">` +
    `<polygon points="16,3 29,16 16,29 3,16" fill="${fill}" stroke="${stroke}" stroke-width="3.2" stroke-linejoin="round"/>` +
    `<circle cx="16" cy="16" r="3.4" fill="${stroke}"/>` +
    `</svg>`
  );
}

/**
 * Generates a crisp 28×28 East-pointing chevron arrow with subtle halo backing
 * (non-SDF so MapLibre renders razor-sharp edges at DPR 1x/2x without SDF distortion).
 */
export function buildRouteArrowSvg(color = '#FFFFFF', halo = 'rgba(255,253,248,0.92)'): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">` +
    `<polyline points="8.5,5.5 19.5,14 8.5,22.5" fill="none" stroke="${halo}" stroke-width="6.4" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<polyline points="8.5,5.5 19.5,14 8.5,22.5" fill="none" stroke="${color}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`
  );
}

export interface DecodedHubSprite {
  id: string;
  image: HTMLImageElement;
  sdf?: boolean;
}

const hubSpriteCache = new Map<string, Promise<HTMLImageElement | null>>();

function decodeSvg(svg: string, size: number): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  const key = `${size}:${svg}`;
  const cached = hubSpriteCache.get(key);
  if (cached) return cached;
  const p = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image(size, size);
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
  hubSpriteCache.set(key, p);
  return p;
}

export async function loadAllHubMapSprites(theme: ThemeMode): Promise<DecodedHubSprite[]> {
  const arrowHalo = theme === 'night' ? 'rgba(8,14,28,0.92)' : 'rgba(255,253,248,0.94)';
  const modes: TransportModeKey[] = ['SEA', 'AIR', 'ROAD', 'RAIL'];
  const specs: Array<{ id: string; svg: string; size: number; sdf?: boolean }> = [
    { id: HUB_ICON_IDS.portNormal, svg: buildPortIconSvg(theme, 'normal'), size: 96 },
    { id: HUB_ICON_IDS.portActive, svg: buildPortIconSvg(theme, 'active'), size: 96 },
    { id: HUB_ICON_IDS.portCongested, svg: buildPortIconSvg(theme, 'congested'), size: 96 },
    { id: HUB_ICON_IDS.warehouseDepot, svg: buildWarehouseIconSvg(theme, 'depot'), size: 96 },
    { id: HUB_ICON_IDS.warehouseIcd, svg: buildWarehouseIconSvg(theme, 'icd'), size: 96 },
    { id: HUB_ICON_IDS.chokepoint, svg: buildChokepointIconSvg(theme), size: 64 },
    {
      id: routeArrowIconId('SEA', true),
      svg: buildRouteArrowSvg(getTrajectoryHex('SEA', theme, true), arrowHalo),
      size: 56,
    },
    ...modes.map((m) => ({
      id: routeArrowIconId(m, false),
      svg: buildRouteArrowSvg(getTrajectoryHex(m, theme, false), arrowHalo),
      size: 56,
    })),
  ];

  const loaded = await Promise.all(
    specs.map((spec) =>
      decodeSvg(spec.svg, spec.size).then((image): DecodedHubSprite | null =>
        image ? { id: spec.id, image, sdf: spec.sdf } : null
      )
    )
  );
  return loaded.filter((item): item is DecodedHubSprite => item !== null);
}
