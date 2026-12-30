import { describe, expect, it } from 'vitest';
import {
  buildGreatCircleSegments,
  buildSkyConfig,
  calculateBearingDeg,
  computeGeoBounds,
  extractRouteSegments,
  MAJOR_CHOKEPOINTS,
  MAP_STYLE_URLS,
  projectAndSplitRoute,
  routeMidpoint,
  splitAntimeridianSegments,
} from './mapGeometry';

describe('mapGeometry — antimeridian, routes, arcs, bounds & projection helpers', () => {
  it('splits polylines crossing the antimeridian without horizontal wrap streaks', () => {
    const segs = splitAntimeridianSegments([
      [170, 10],
      [-170, 20],
    ]);
    expect(segs).toHaveLength(2);
    expect(segs[0][0]).toEqual([170, 10]);
    expect(segs[0][1][0]).toBe(180);
    expect(segs[0][1][1]).toBeCloseTo(15, 5);
    expect(segs[1][0][0]).toBe(-180);
    expect(segs[1][0][1]).toBeCloseTo(15, 5);
    expect(segs[1][1]).toEqual([-170, 20]);

    // Verify no consecutive pair jumps > 180 degrees in any output segment
    for (const seg of segs) {
      for (let i = 1; i < seg.length; i++) {
        expect(Math.abs(seg[i][0] - seg[i - 1][0])).toBeLessThanOrEqual(180);
      }
    }
  });

  it('keeps MultiLineString sub-lines separate instead of flattening them', () => {
    const segs = extractRouteSegments({
      type: 'MultiLineString',
      coordinates: [
        [
          [72.8, 18.9],
          [74.0, 20.0],
        ],
        [
          [4.4, 51.9],
          [5.1, 52.1],
        ],
      ],
    });
    expect(segs).toHaveLength(2);
    expect(segs[0]).toEqual([
      [72.8, 18.9],
      [74.0, 20.0],
    ]);
    expect(segs[1]).toEqual([
      [4.4, 51.9],
      [5.1, 52.1],
    ]);
  });

  it('builds smooth antimeridian-safe great-circle arcs for trans-Pacific air routes', () => {
    const segs = buildGreatCircleSegments([139.7, 35.6], [-118.2, 33.9], 48);
    expect(segs.length).toBeGreaterThanOrEqual(2);
    for (const seg of segs) {
      for (let i = 1; i < seg.length; i++) {
        expect(Math.abs(seg[i][0] - seg[i - 1][0])).toBeLessThanOrEqual(180);
      }
    }
    const start = segs[0][0];
    const end = segs[segs.length - 1][segs[segs.length - 1].length - 1];
    expect(start[0]).toBeCloseTo(139.7, 2);
    expect(start[1]).toBeCloseTo(35.6, 2);
    expect(end[0]).toBeCloseTo(-118.2, 2);
    expect(end[1]).toBeCloseTo(33.9, 2);
  });

  it('splits a route cleanly into completed and remaining segments at a live marker', () => {
    const segs: [number, number][][] = [
      [
        [70, 10],
        [75, 10],
        [80, 10],
      ],
    ];
    const res = projectAndSplitRoute(segs, 75, 10.1);
    expect(res).not.toBeNull();
    expect(res!.lng).toBeCloseTo(75, 4);
    expect(res!.lat).toBeCloseTo(10, 4);
    expect(res!.heading).toBeCloseTo(89.57, 1); // true spherical bearing East at 10°N
    expect(res!.completed[0][0]).toEqual([70, 10]);
    expect(res!.completed[0][res!.completed[0].length - 1][0]).toBeCloseTo(75, 4);
    expect(res!.remaining[0][0][0]).toBeCloseTo(75, 4);
    expect(res!.remaining[0][res!.remaining[0].length - 1]).toEqual([80, 10]);
  });

  it('computes midpoint and bearings accurately', () => {
    expect(calculateBearingDeg(0, 0, 0, 10)).toBeCloseTo(0, 1);
    expect(calculateBearingDeg(0, 0, 10, 0)).toBeCloseTo(90, 1);
    expect(calculateBearingDeg(0, 10, 0, 0)).toBeCloseTo(180, 1);
    expect(calculateBearingDeg(10, 0, 0, 0)).toBeCloseTo(270, 1);

    const mid = routeMidpoint([
      [
        [0, 0],
        [10, 0],
      ],
    ]);
    expect(mid).toEqual([5, 0]);
  });

  it('computes padded bounding boxes and handles empty/global spans safely', () => {
    expect(computeGeoBounds([])).toBeNull();
    const single = computeGeoBounds([[72.9, 18.9]], 4.0);
    expect(single).not.toBeNull();
    expect(single![1][0] - single![0][0]).toBeCloseTo(4.0, 4);
    expect(single![1][1] - single![0][1]).toBeCloseTo(4.0, 4);

    // Wide Pacific wrap returns null so caller resets to global camera
    expect(
      computeGeoBounds([
        [-170, 10],
        [170, 20],
      ])
    ).toBeNull();
  });

  it('provides valid OpenFreeMap style URLs, chokepoints, and projection sky configs', () => {
    expect(MAP_STYLE_URLS.light).toContain('openfreemap.org/styles/liberty');
    expect(MAP_STYLE_URLS.night).toContain('openfreemap.org/styles/dark');
    expect(MAJOR_CHOKEPOINTS.length).toBeGreaterThanOrEqual(6);

    const flatSky = buildSkyConfig('night', 'mercator');
    expect(flatSky['atmosphere-blend']).toBe(0);
    expect(flatSky['sky-color']).toBe('transparent');
    expect(flatSky['horizon-color']).toBe('transparent');
    expect(flatSky['fog-color']).toBe('transparent');
    expect(flatSky['sky-horizon-blend']).toBe(0);
    expect(flatSky['horizon-fog-blend']).toBe(1);
    expect(flatSky['fog-ground-blend']).toBe(1);

    const nightGlobeSky = buildSkyConfig('night', 'globe');
    expect(nightGlobeSky['sky-color']).toBe('#090F22');
    expect(nightGlobeSky['atmosphere-blend']).not.toBe(0);

    const lightGlobeSky = buildSkyConfig('light', 'globe');
    expect(lightGlobeSky['horizon-color']).toBe('#F4F2EA');
  });
});
