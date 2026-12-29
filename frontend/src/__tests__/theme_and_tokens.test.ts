import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { THEME_STORAGE_KEY } from '@/store/useThemeStore';
import { prefersReducedMotion } from '@/hooks/useReducedMotionPref';
import { SPRING_SNAPPY, DRAWER_EASE } from '@/components/ui/animate';

const GLOBALS_CSS_PATH = path.resolve(process.cwd(), 'src/app/globals.css');

function readGlobalsCss(): string {
  return fs.readFileSync(GLOBALS_CSS_PATH, 'utf-8');
}

function extractThemeBlock(css: string, selector: string): string {
  const idx = css.indexOf(selector);
  if (idx === -1) return '';
  const openBrace = css.indexOf('{', idx);
  if (openBrace === -1) return '';
  const closeBrace = css.indexOf('}', openBrace);
  if (closeBrace === -1) return '';
  return css.slice(openBrace + 1, closeBrace);
}

describe('Design System Tokens, Dual Theme & Motion Rules', () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
  });

  it('defines all Light Felt Editorial tokens and 24px dot-grid in globals.css', () => {
    const css = readGlobalsCss();
    const lightBlock = extractThemeBlock(css, '[data-theme="light"]');
    expect(lightBlock).not.toBe('');

    const requiredLightTokens = [
      '#F4F2EA', // Felt warm archival paper canvas
      '#ECEBE3', // Secondary header/filter band
      '#1C1B18', // Charcoal ink
      '#F5C0C0', // Rose Quartz CTA highlight
      '#5F509D', // Violet Topaz
      '#A7531B', // Burnt Ochre
      '#2E6B9E', // Cartographic Blue
      '#0F6B5B', // Jade
    ];

    for (const token of requiredLightTokens) {
      expect(lightBlock.toUpperCase()).toContain(token);
    }

    // 24px dot-grid rule
    expect(css).toContain('.canvas-dot-grid');
    expect(css).toContain('24px 24px');
  });

  it('defines Night Obsidian UI & Globe tokens (never pure #000000 canvas)', () => {
    const css = readGlobalsCss();
    const nightBlock = extractThemeBlock(css, '[data-theme="night"]');
    expect(nightBlock).not.toBe('');

    const requiredNightTokens = [
      '#0F1115', // Obsidian canvas
      '#16191F', // L1 surface
      '#1E222A', // L2 raised surface
      '#0C1021', // Deep indigo space backdrop
      '#182856', // Ocean sphere
      '#509CFF', // Atmospheric rim / primary accent
      '#FF4090', // Rose-magenta trajectories
    ];

    for (const token of requiredNightTokens) {
      expect(nightBlock.toUpperCase()).toContain(token);
    }

    // Hairline border rgba(255, 255, 255, 0.08) and no pure black canvas
    expect(nightBlock).toContain('rgba(255, 255, 255, 0.08)');
    expect(nightBlock).not.toMatch(/--bg-canvas:\s*#000000/i);
    expect(nightBlock).not.toMatch(/--bg-space:\s*#000000/i);

    // #2DE2E6 cyan-aqua trajectory color (checked across globals.css + M2 map lighting once landed)
    const mapDir = path.resolve(process.cwd(), 'src/components/map');
    const hasM2Map = fs.existsSync(path.join(mapDir, 'globeLighting.ts')) || fs.existsSync(path.join(mapDir, 'GlobeMap.tsx'));
    if (hasM2Map || process.env.GATE_STRICT === '1') {
      const combined = [
        css,
        fs.existsSync(path.join(mapDir, 'globeLighting.ts'))
          ? fs.readFileSync(path.join(mapDir, 'globeLighting.ts'), 'utf-8')
          : '',
        fs.existsSync(path.join(mapDir, 'GlobeMap.tsx'))
          ? fs.readFileSync(path.join(mapDir, 'GlobeMap.tsx'), 'utf-8')
          : '',
      ]
        .join('\n')
        .toUpperCase();
      expect(combined).toContain('#2DE2E6');
    }
  });

  it('enforces prefers-reduced-motion rules in CSS, layout, and motion helper', () => {
    const css = readGlobalsCss();
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('animation-duration: 0.01ms !important');
    expect(css).toContain('transition-duration: 0.01ms !important');

    const layoutSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/app/layout.tsx'),
      'utf-8'
    );
    expect(layoutSrc).toContain('reducedMotion="user"');
    expect(layoutSrc).toContain('Space_Grotesk');
    expect(layoutSrc).toContain('Newsreader');
    expect(layoutSrc).toContain('IBM_Plex_Sans');
    expect(layoutSrc).toContain('IBM_Plex_Mono');

    // Runtime helper behavior
    (globalThis as Record<string, unknown>).window = {
      matchMedia: (query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
      }),
    };
    expect(prefersReducedMotion()).toBe(true);

    (globalThis as Record<string, unknown>).window = {
      matchMedia: () => ({ matches: false }),
    };
    expect(prefersReducedMotion()).toBe(false);
  });

  it('verifies ThemeProvider storage contract and physics spring constants', () => {
    expect(THEME_STORAGE_KEY).toBe('nexafreight_theme');

    const themeStoreSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/store/useThemeStore.tsx'),
      'utf-8'
    );
    expect(themeStoreSrc).toContain("useState<ThemeMode>('light')");
    expect(themeStoreSrc).toContain("root.setAttribute('data-theme', theme)");
    expect(themeStoreSrc).toContain("theme === 'night' ? 'dark' : 'light'");

    // Critically damped spring & 180-220ms drawer curve per SPEC §7
    expect(SPRING_SNAPPY).toMatchObject({ type: 'spring', stiffness: 400, damping: 30 });
    expect(DRAWER_EASE).toMatchObject({ duration: 0.2, ease: [0.16, 1, 0.3, 1] });
  });
});
