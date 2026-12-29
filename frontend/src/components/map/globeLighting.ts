import { AmbientLight, DirectionalLight, LightingEffect } from '@deck.gl/core';
import type { ThemeMode } from '@/types/panels';

export type RgbaColor = [number, number, number, number];
export type RgbColor = [number, number, number];

export interface GlobeAtmosphereConfig {
  hex: string;
  color: string;
  innerColor: string;
  outerFade: string;
  opacity: number;
  altitude: number;
  rimColorRgba: RgbaColor;
}

export interface TrajectoryPaletteHex {
  SEA: string;
  AIR: string;
  ROAD: string;
  RAIL: string;
  DISRUPTED: string;
}

export interface TrajectoryPaletteRgba {
  SEA: RgbaColor;
  AIR: RgbaColor;
  ROAD: RgbaColor;
  RAIL: RgbaColor;
  DISRUPTED: RgbaColor;
}

export interface GlobeMaterialTuning {
  ambient: number;
  diffuse: number;
  shininess: number;
  specularColor: RgbColor;
}

export interface GlobeLightingConfig {
  theme: ThemeMode;
  spaceBackground: string;
  oceanHex: string;
  landHex: string;
  coastlineHex: string;
  oceanRgba: RgbaColor;
  landRgba: RgbaColor;
  coastlineRgba: RgbaColor;
  graticuleRgba: RgbaColor;
  routeCasingRgba: RgbaColor;
  atmosphere: GlobeAtmosphereConfig;
  trajectoriesHex: TrajectoryPaletteHex;
  trajectoriesRgba: TrajectoryPaletteRgba;
  ambient: {
    color: RgbColor;
    intensity: number;
  };
  directional: {
    color: RgbColor;
    intensity: number;
    direction: [number, number, number];
  };
  material: GlobeMaterialTuning;
  landMaterial: GlobeMaterialTuning;
  ambientLight: AmbientLight;
  directionalLight: DirectionalLight;
  rimLight: DirectionalLight;
  lightingEffect: LightingEffect;
}

export function hexToRgba(hex: string, alpha = 255): RgbaColor {
  const clean = hex.replace('#', '').trim();
  const normalized =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean;
  const num = Number.parseInt(normalized, 16);
  if (!Number.isFinite(num)) {
    return [0, 0, 0, alpha];
  }
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return [r, g, b, Math.max(0, Math.min(255, Math.round(alpha)))];
}

const LIGHT_TRAJECTORIES_HEX: TrajectoryPaletteHex = {
  SEA: '#2E6B9E',
  AIR: '#5F509D',
  ROAD: '#0F6B5B',
  RAIL: '#A7531B',
  DISRUPTED: '#B63245',
};

const NIGHT_TRAJECTORIES_HEX: TrajectoryPaletteHex = {
  SEA: '#FF4090',
  AIR: '#2DE2E6',
  ROAD: '#2BA88A',
  RAIL: '#509CFF',
  DISRUPTED: '#E54D62',
};

export function getTrajectoryHex(
  mode: string | undefined,
  theme: ThemeMode,
  disrupted = false
): string {
  const palette = theme === 'night' ? NIGHT_TRAJECTORIES_HEX : LIGHT_TRAJECTORIES_HEX;
  if (disrupted) return palette.DISRUPTED;
  const norm = String(mode ?? 'SEA').trim().toUpperCase();
  if (norm === 'AIR' || norm === 'FLIGHT') return palette.AIR;
  if (norm === 'ROAD' || norm === 'TRUCK') return palette.ROAD;
  if (norm === 'RAIL' || norm === 'TRAIN') return palette.RAIL;
  return palette.SEA;
}

export function getTrajectoryRgba(
  mode: string | undefined,
  theme: ThemeMode,
  disrupted = false,
  alpha = 235
): RgbaColor {
  return hexToRgba(getTrajectoryHex(mode, theme, disrupted), alpha);
}

export function getPortColorRgba(
  congestionIndex: number | null | undefined,
  theme: ThemeMode
): RgbaColor {
  const c =
    typeof congestionIndex === 'number' && Number.isFinite(congestionIndex) ? congestionIndex : 1.0;
  if (c >= 1.5) {
    return theme === 'night' ? hexToRgba('#E54D62', 240) : hexToRgba('#B63245', 240);
  }
  if (c >= 1.2) {
    return theme === 'night' ? hexToRgba('#D4A032', 235) : hexToRgba('#A7531B', 235);
  }
  return theme === 'night' ? hexToRgba('#2DE2E6', 230) : hexToRgba('#2E6B9E', 230);
}

export function createDeckLightingEffect(theme: ThemeMode): {
  ambientLight: AmbientLight;
  directionalLight: DirectionalLight;
  rimLight: DirectionalLight;
  lightingEffect: LightingEffect;
} {
  if (theme === 'night') {
    const ambientLight = new AmbientLight({
      color: [76, 112, 188],
      intensity: 0.68,
    });
    // Strong cool-blue key light carving deep spherical curvature across cobalt ocean
    const directionalLight = new DirectionalLight({
      color: [188, 220, 255],
      intensity: 1.95,
      direction: [-1.6, -1.0, -1.05],
    });
    // Subtle Fresnel limb fill so the dark horizon pops effortlessly against #0C1021 space
    const rimLight = new DirectionalLight({
      color: [80, 156, 255],
      intensity: 0.72,
      direction: [1.6, 1.1, 0.4],
    });
    const lightingEffect = new LightingEffect({ ambientLight, directionalLight, rimLight });
    return { ambientLight, directionalLight, rimLight, lightingEffect };
  }

  // Light Mode: balanced warm NW directional key light + lower ambient for crisp archival relief
  const ambientLight = new AmbientLight({
    color: [248, 244, 236],
    intensity: 0.82,
  });
  const directionalLight = new DirectionalLight({
    color: [255, 246, 232],
    intensity: 1.15,
    direction: [-1.5, -1.1, -1.0],
  });
  // Soft cool slate-blue horizon bounce to prevent flat white-blob washout
  const rimLight = new DirectionalLight({
    color: [180, 206, 238],
    intensity: 0.34,
    direction: [1.3, 1.0, -0.7],
  });
  const lightingEffect = new LightingEffect({ ambientLight, directionalLight, rimLight });
  return { ambientLight, directionalLight, rimLight, lightingEffect };
}

export function getGlobeLightingConfig(theme: ThemeMode): GlobeLightingConfig {
  const { ambientLight, directionalLight, rimLight, lightingEffect } =
    createDeckLightingEffect(theme);

  if (theme === 'night') {
    return {
      theme: 'night',
      spaceBackground: '#0C1021',
      oceanHex: '#16295A',
      landHex: '#0F1A38',
      coastlineHex: '#3B62B8',
      oceanRgba: [22, 41, 90, 255],
      landRgba: [15, 26, 56, 255],
      coastlineRgba: [59, 98, 184, 255],
      graticuleRgba: [80, 156, 255, 42],
      routeCasingRgba: [9, 14, 32, 222],
      atmosphere: {
        hex: '#509CFF',
        color: 'rgba(80, 156, 255, 0.52)',
        innerColor: 'rgba(116, 184, 255, 0.34)',
        outerFade: '#0C1021',
        opacity: 0.52,
        altitude: 0.24,
        rimColorRgba: [80, 156, 255, 138],
      },
      trajectoriesHex: NIGHT_TRAJECTORIES_HEX,
      trajectoriesRgba: {
        SEA: hexToRgba('#FF4090', 238),
        AIR: hexToRgba('#2DE2E6', 238),
        ROAD: hexToRgba('#2BA88A', 238),
        RAIL: hexToRgba('#509CFF', 238),
        DISRUPTED: hexToRgba('#E54D62', 248),
      },
      ambient: {
        color: [76, 112, 188],
        intensity: 0.68,
      },
      directional: {
        color: [188, 220, 255],
        intensity: 1.95,
        direction: [-1.6, -1.0, -1.05],
      },
      material: {
        ambient: 0.32,
        diffuse: 0.84,
        shininess: 48,
        specularColor: [120, 188, 255],
      },
      landMaterial: {
        ambient: 0.38,
        diffuse: 0.72,
        shininess: 10,
        specularColor: [72, 118, 200],
      },
      ambientLight,
      directionalLight,
      rimLight,
      lightingEffect,
    };
  }

  return {
    theme: 'light',
    spaceBackground: '#F4F2EA',
    oceanHex: '#C2D7EA',
    landHex: '#FDFCF8',
    coastlineHex: 'rgba(37, 70, 133, 0.36)',
    oceanRgba: [194, 215, 234, 255],
    landRgba: [253, 252, 248, 255],
    coastlineRgba: [37, 70, 133, 92],
    graticuleRgba: [37, 70, 133, 28],
    routeCasingRgba: [255, 255, 255, 224],
    atmosphere: {
      hex: '#5D92C6',
      color: 'rgba(93, 146, 198, 0.16)',
      innerColor: 'rgba(138, 187, 255, 0.10)',
      outerFade: '#F4F2EA',
      opacity: 0.16,
      altitude: 0.08,
      rimColorRgba: [93, 146, 198, 68],
    },
    trajectoriesHex: LIGHT_TRAJECTORIES_HEX,
    trajectoriesRgba: {
      SEA: hexToRgba('#2E6B9E', 235),
      AIR: hexToRgba('#5F509D', 235),
      ROAD: hexToRgba('#0F6B5B', 235),
      RAIL: hexToRgba('#A7531B', 235),
      DISRUPTED: hexToRgba('#B63245', 248),
    },
    ambient: {
      color: [248, 244, 236],
      intensity: 0.82,
    },
    directional: {
      color: [255, 246, 232],
      intensity: 1.15,
      direction: [-1.5, -1.1, -1.0],
    },
    material: {
      ambient: 0.36,
      diffuse: 0.72,
      shininess: 26,
      specularColor: [232, 242, 255],
    },
    landMaterial: {
      ambient: 0.44,
      diffuse: 0.68,
      shininess: 4,
      specularColor: [250, 248, 242],
    },
    ambientLight,
    directionalLight,
    rimLight,
    lightingEffect,
  };
}
