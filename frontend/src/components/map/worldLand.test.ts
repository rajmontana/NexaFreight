import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  extractCoastlineSegments,
  normalizeWorldLandForFill,
  type LngLat,
} from './worldLand';

function loadRealWorldLand(): GeoJSON.FeatureCollection {
  const path = resolve(process.cwd(), 'public/data/world-land-110m.geojson');
  return JSON.parse(readFileSync(path, 'utf8')) as GeoJSON.FeatureCollection;
}

function findMaxLonJump(ring: LngLat[]): number {
  let maxJump = 0;
  for (let i = 1; i < ring.length; i++) {
    const jump = Math.abs(ring[i][0] - ring[i - 1][0]);
    if (jump > maxJump) maxJump = jump;
  }
  return maxJump;
}

describe('worldLand antimeridian & polar normalization', () => {
  it('eliminates all >180° longitude jumps on real world-land-110m.geojson in globe mode', () => {
    const raw = loadRealWorldLand();
    const normalized = normalizeWorldLandForFill(raw, 'globe');

    expect(normalized.features.length).toBeGreaterThanOrEqual(raw.features.length);

    let maxJump = 0;
    let antarcticaMinLat = 0;
    let allWithinBounds = true;

    for (const f of normalized.features) {
      const g = f.geometry;
      const polys =
        g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      for (const poly of polys) {
        for (const ring of poly as LngLat[][]) {
          expect(ring.length).toBeGreaterThanOrEqual(4);
          maxJump = Math.max(maxJump, findMaxLonJump(ring));
          for (const [lon, lat] of ring) {
            if (lon < -180.0001 || lon > 180.0001 || lat < -90 || lat > 90) {
              allWithinBounds = false;
            }
            if ((f.properties as { name?: string })?.name === 'Antarctica') {
              antarcticaMinLat = Math.min(antarcticaMinLat, lat);
            }
          }
        }
      }
    }

    expect(allWithinBounds).toBe(true);
    expect(maxJump).toBeLessThanOrEqual(180);
    expect(antarcticaMinLat).toBeCloseTo(-89.9, 2);
  });

  it('eliminates all >180° jumps in mercator mode and caps Antarctica at -85.8', () => {
    const raw = loadRealWorldLand();
    const normalized = normalizeWorldLandForFill(raw, 'mercator');

    let maxJump = 0;
    let antarcticaMinLat = 0;

    for (const f of normalized.features) {
      const g = f.geometry;
      const polys =
        g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      for (const poly of polys) {
        for (const ring of poly as LngLat[][]) {
          maxJump = Math.max(maxJump, findMaxLonJump(ring));
          if ((f.properties as { name?: string })?.name === 'Antarctica') {
            for (const [, lat] of ring) {
              antarcticaMinLat = Math.min(antarcticaMinLat, lat);
            }
          }
        }
      }
    }

    expect(maxJump).toBeLessThanOrEqual(180);
    expect(antarcticaMinLat).toBeCloseTo(-85.8, 2);
  });

  it('splits coastline segments at every antimeridian jump so no horizontal chord is drawn', () => {
    const raw = loadRealWorldLand();
    const segments = extractCoastlineSegments(raw);

    expect(segments.length).toBeGreaterThan(raw.features.length);
    for (const seg of segments) {
      expect(seg.length).toBeGreaterThanOrEqual(2);
      expect(findMaxLonJump(seg)).toBeLessThanOrEqual(180);
    }
  });

  it('does not mutate the input FeatureCollection', () => {
    const raw = loadRealWorldLand();
    const ant = raw.features.find((f) => (f.properties as { name?: string })?.name === 'Antarctica');
    const origLen = (ant?.geometry as GeoJSON.MultiPolygon).coordinates[7][0].length;
    normalizeWorldLandForFill(raw, 'globe');
    const afterLen = (ant?.geometry as GeoJSON.MultiPolygon).coordinates[7][0].length;
    expect(afterLen).toBe(origLen);
  });

  it('handles empty collections and simple non-crossing polygons cleanly', () => {
    const empty = normalizeWorldLandForFill({ type: 'FeatureCollection', features: [] }, 'globe');
    expect(empty.features).toEqual([]);
    expect(extractCoastlineSegments({ type: 'FeatureCollection', features: [] })).toEqual([]);

    const box: GeoJSON.Feature = {
      type: 'Feature',
      properties: { name: 'Box' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [10, 10],
            [20, 10],
            [20, 20],
            [10, 20],
            [10, 10],
          ],
        ],
      },
    };
    const out = normalizeWorldLandForFill({ type: 'FeatureCollection', features: [box] }, 'globe');
    expect(out.features).toHaveLength(1);
    expect(out.features[0]).toBe(box);
  });

  it('splits Fiji across ±180° into two non-degenerate closed rings', () => {
    const raw = loadRealWorldLand();
    const fiji = raw.features.find((f) => (f.properties as { name?: string })?.name === 'Fiji')!;
    const rawMp = fiji.geometry as GeoJSON.MultiPolygon;
    const out = normalizeWorldLandForFill({ type: 'FeatureCollection', features: [fiji] }, 'globe');
    const mp = out.features[0].geometry as GeoJSON.MultiPolygon;
    // Original Fiji has 2 polygons (1 crossing ±180°), so splitting produces 3 polygons
    expect(mp.coordinates.length).toBe(rawMp.coordinates.length + 1);
    for (const poly of mp.coordinates) {
      const ring = poly[0] as LngLat[];
      expect(findMaxLonJump(ring)).toBeLessThanOrEqual(180);
      expect(ring[0]).toEqual(ring[ring.length - 1]);
    }
  });
});
