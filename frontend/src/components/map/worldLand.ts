export type LngLat = [number, number];

function clipPolygonHalfPlane(
  ring: LngLat[],
  isInside: (p: LngLat) => boolean,
  intersect: (a: LngLat, b: LngLat) => LngLat
): LngLat[] {
  if (ring.length < 3) return [];
  const open =
    ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
      ? ring.slice(0, -1)
      : ring;
  if (open.length < 3) return [];

  const out: LngLat[] = [];
  let prev = open[open.length - 1];
  let prevIn = isInside(prev);

  for (let i = 0; i < open.length; i++) {
    const curr = open[i];
    const currIn = isInside(curr);
    if (currIn) {
      if (!prevIn) out.push(intersect(prev, curr));
      out.push(curr);
    } else if (prevIn) {
      out.push(intersect(prev, curr));
    }
    prev = curr;
    prevIn = currIn;
  }

  return out;
}

function intersectVertical(a: LngLat, b: LngLat, x: number): LngLat {
  const dx = b[0] - a[0];
  if (Math.abs(dx) < 1e-12) return [x, a[1]];
  const t = (x - a[0]) / dx;
  return [x, a[1] + t * (b[1] - a[1])];
}

function hasLonJump(ring: LngLat[]): boolean {
  for (let i = 1; i < ring.length; i++) {
    if (Math.abs(ring[i][0] - ring[i - 1][0]) > 180) return true;
  }
  return false;
}

function closeRing(pts: LngLat[]): LngLat[] {
  if (pts.length === 0) return pts;
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return pts;
  return [...pts, [first[0], first[1]]];
}

/**
 * Normalizes a closed ring that crosses the antimeridian (±180°).
 * - Circumpolar southern rings (Antarctica) are closed through the South Pole strip
 *   so deck.gl GlobeView renders no polar hole/triangle and no horizontal chord.
 * - Island/continent rings crossing ±180° (e.g. Fiji, Russia) are unwrapped and
 *   Sutherland-Hodgman clipped cleanly to [-180, 180] strips.
 */
function normalizeOuterRing(rawRing: LngLat[], poleLat: number): LngLat[][] {
  if (rawRing.length < 4) return [];
  if (!hasLonJump(rawRing)) return [rawRing];

  const isClosed =
    rawRing[0][0] === rawRing[rawRing.length - 1][0] &&
    rawRing[0][1] === rawRing[rawRing.length - 1][1];
  const open = isClosed ? rawRing.slice(0, -1) : rawRing.slice();

  let maxLat = -Infinity;
  let internalJump = false;
  for (let i = 0; i < open.length; i++) {
    if (open[i][1] > maxLat) maxLat = open[i][1];
    if (i > 0 && Math.abs(open[i][0] - open[i - 1][0]) > 180) {
      internalJump = true;
    }
  }

  const firstLon = open[0][0];
  const lastLon = open[open.length - 1][0];
  const isSouthPolarCap =
    !internalJump &&
    maxLat < -50 &&
    ((firstLon <= -179 && lastLon >= 179) || (firstLon >= 179 && lastLon <= -179));

  if (isSouthPolarCap) {
    const out: LngLat[] = open.slice();
    const step = 15;
    if (lastLon >= 179) {
      for (let lon = 180; lon >= -180; lon -= step) {
        out.push([lon, poleLat]);
      }
    } else {
      for (let lon = -180; lon <= 180; lon += step) {
        out.push([lon, poleLat]);
      }
    }
    return [closeRing(out)];
  }

  // General antimeridian-crossing ring: unwrap continuously, then clip per 360° strip
  const unwrapped: LngLat[] = [[open[0][0], open[0][1]]];
  let minLon = open[0][0];
  let maxLon = open[0][0];
  for (let i = 1; i < open.length; i++) {
    const prevLon = unwrapped[i - 1][0];
    let lon = open[i][0];
    while (lon - prevLon > 180) lon -= 360;
    while (lon - prevLon < -180) lon += 360;
    unwrapped.push([lon, open[i][1]]);
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }

  const minK = Math.floor((minLon + 180) / 360);
  const maxK = Math.floor((maxLon + 180) / 360);
  const result: LngLat[][] = [];

  for (let k = minK; k <= maxK; k++) {
    const xMin = k * 360 - 180;
    const xMax = k * 360 + 180;
    let clipped = clipPolygonHalfPlane(
      unwrapped,
      (p) => p[0] >= xMin,
      (a, b) => intersectVertical(a, b, xMin)
    );
    clipped = clipPolygonHalfPlane(
      clipped,
      (p) => p[0] <= xMax,
      (a, b) => intersectVertical(a, b, xMax)
    );
    if (clipped.length < 3) continue;

    let lo = Infinity;
    let hi = -Infinity;
    const shifted: LngLat[] = clipped.map(([x, y]) => {
      const sx = x - k * 360;
      if (sx < lo) lo = sx;
      if (sx > hi) hi = sx;
      return [sx, y];
    });
    if (hi - lo > 1e-6) {
      result.push(closeRing(shifted));
    }
  }

  return result.length > 0 ? result : [rawRing];
}

/**
 * Returns a normalized copy of world-land GeoJSON safe for filled rendering
 * in both deck.gl GlobeView (poleLat = -89.9) and MapView (poleLat = -85.8).
 * Does not mutate the input object.
 */
export function normalizeWorldLandForFill(
  fc: GeoJSON.FeatureCollection,
  projection: 'globe' | 'mercator'
): GeoJSON.FeatureCollection {
  const poleLat = projection === 'globe' ? -89.9 : -85.8;
  const features: GeoJSON.Feature[] = [];

  for (const f of fc.features) {
    const g = f.geometry;
    if (!g) continue;

    if (g.type === 'Polygon') {
      const outerParts = normalizeOuterRing(g.coordinates[0] as LngLat[], poleLat);
      if (outerParts.length === 1 && outerParts[0] === g.coordinates[0]) {
        features.push(f);
      } else {
        const holes = g.coordinates.slice(1) as LngLat[][];
        for (const outer of outerParts) {
          features.push({
            ...f,
            geometry: {
              type: 'Polygon',
              coordinates: [outer, ...(holes.length > 0 && outerParts.length === 1 ? holes : [])],
            },
          });
        }
      }
      continue;
    }

    if (g.type === 'MultiPolygon') {
      let modified = false;
      const outPolys: LngLat[][][] = [];
      for (const poly of g.coordinates) {
        const rawOuter = poly[0] as LngLat[];
        const outerParts = normalizeOuterRing(rawOuter, poleLat);
        if (outerParts.length === 1 && outerParts[0] === rawOuter) {
          outPolys.push(poly as LngLat[][]);
        } else {
          modified = true;
          const holes = poly.slice(1) as LngLat[][];
          for (const outer of outerParts) {
            outPolys.push([outer, ...(holes.length > 0 && outerParts.length === 1 ? holes : [])]);
          }
        }
      }
      if (!modified) {
        features.push(f);
      } else {
        features.push({
          ...f,
          geometry: {
            type: 'MultiPolygon',
            coordinates: outPolys,
          },
        });
      }
      continue;
    }

    features.push(f);
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

/**
 * Extracts coastline polyline segments split at every antimeridian jump (|Δlon| > 180)
 * so PathLayer never draws horizontal chords across Antarctica, Russia, or Fiji.
 */
export function extractCoastlineSegments(fc: GeoJSON.FeatureCollection): LngLat[][] {
  const segments: LngLat[][] = [];

  const processRing = (ring: LngLat[]) => {
    if (ring.length < 2) return;
    let current: LngLat[] = [ring[0]];
    for (let i = 1; i < ring.length; i++) {
      const prev = ring[i - 1];
      const curr = ring[i];
      if (Math.abs(curr[0] - prev[0]) > 180) {
        if (current.length >= 2) segments.push(current);
        current = [curr];
      } else {
        current.push(curr);
      }
    }
    if (current.length >= 2) segments.push(current);
  };

  for (const f of fc.features) {
    const g = f.geometry;
    if (!g) continue;
    if (g.type === 'Polygon') {
      for (const ring of g.coordinates) processRing(ring as LngLat[]);
    } else if (g.type === 'MultiPolygon') {
      for (const poly of g.coordinates) {
        for (const ring of poly) processRing(ring as LngLat[]);
      }
    }
  }

  return segments;
}
