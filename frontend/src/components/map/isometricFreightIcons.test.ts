import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildIsometricFreightSvg,
  buildIsometricMapMarkerSvg,
  facingForHeading,
  isometricIconId,
  orientationForHeading,
} from './isometricFreightIcons';
import type { TransportModeKey } from './globeMath';

describe('isometricFreightIcons — orientations, SVGs, colors & public assets', () => {
  it('maps compass headings cleanly to upright East/West isometric facings', () => {
    expect(facingForHeading(0)).toBe('right');
    expect(facingForHeading(90)).toBe('right');
    expect(facingForHeading(179.9)).toBe('right');
    expect(facingForHeading(180)).toBe('left');
    expect(facingForHeading(270)).toBe('left');
    expect(facingForHeading(359.5)).toBe('left');
    expect(facingForHeading(-45)).toBe('left');
    expect(facingForHeading(450)).toBe('right');
    expect(facingForHeading(null)).toBe('right');
    expect(facingForHeading(Number.NaN)).toBe('right');
  });

  it('orients 30° isometric sprites straight along corridor bearings without inverting', () => {
    expect(orientationForHeading(90)).toEqual({
      facing: 'right',
      rotateDeg: -30,
      svgInnerRotateDeg: -30,
    });
    expect(orientationForHeading(270)).toEqual({
      facing: 'left',
      rotateDeg: 30,
      svgInnerRotateDeg: -30,
    });
    expect(orientationForHeading(120)).toEqual({
      facing: 'right',
      rotateDeg: 0,
      svgInnerRotateDeg: 0,
    });
    expect(orientationForHeading(240)).toEqual({
      facing: 'left',
      rotateDeg: 0,
      svgInnerRotateDeg: 0,
    });
    expect(orientationForHeading(60)).toEqual({
      facing: 'right',
      rotateDeg: -55,
      svgInnerRotateDeg: -55,
    });
    expect(orientationForHeading(-90)).toEqual({
      facing: 'left',
      rotateDeg: 30,
      svgInnerRotateDeg: -30,
    });
    expect(orientationForHeading(null)).toEqual({
      facing: 'right',
      rotateDeg: 0,
      svgInnerRotateDeg: 0,
    });
  });

  it('produces unique icon IDs for every mode, facing, and status variant', () => {
    const ids = new Set<string>();
    const modes: TransportModeKey[] = ['SEA', 'AIR', 'ROAD', 'RAIL'];
    for (const mode of modes) {
      for (const facing of ['right', 'left'] as const) {
        for (const variant of ['normal', 'disrupted', 'selected'] as const) {
          ids.add(isometricIconId(mode, facing, variant));
        }
      }
    }
    expect(ids.size).toBe(24);
  });

  it('builds valid distinct isometric SVG markup for all 4 modes and themes', () => {
    const modes: TransportModeKey[] = ['SEA', 'AIR', 'ROAD', 'RAIL'];
    const svgs = new Set<string>();
    for (const mode of modes) {
      const right = buildIsometricFreightSvg(mode, 'right');
      const left = buildIsometricFreightSvg(mode, 'left');
      expect(right).toContain('<svg ');
      expect(right).toContain('viewBox="0 0 64 64"');
      expect(right).not.toEqual(left);
      svgs.add(right);

      const lightDis = buildIsometricMapMarkerSvg(mode, 'light', 'right', 'disrupted');
      const nightSel = buildIsometricMapMarkerSvg(mode, 'night', 'left', 'selected');
      expect(lightDis).toContain('#B63245');
      expect(nightSel).toContain('#FFFFFF');
    }
    expect(svgs.size).toBe(4);
  });

  it('matches the signature yellow/slate/navy reference colors on the ROAD truck', () => {
    const road = buildIsometricFreightSvg('ROAD', 'right');
    expect(road).toContain('#FFD74A'); // sunlit yellow cab roof
    expect(road).toContain('#8BAAC0'); // cool slate cargo box side
    expect(road).toContain('#2B4974'); // deep navy windows
  });

  it('writes static isometric SVGs to public/icons/freight for reuse in Legend & UI', () => {
    for (const mode of ['sea', 'air', 'road', 'rail']) {
      const p = path.resolve(process.cwd(), 'public', 'icons', 'freight', `${mode}.svg`);
      expect(fs.existsSync(p)).toBe(true);
      const raw = fs.readFileSync(p, 'utf-8');
      expect(raw).toContain('viewBox="0 0 64 64"');
    }
  });
});
