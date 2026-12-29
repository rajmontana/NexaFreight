export type TransportModeKey = 'SEA' | 'AIR' | 'ROAD' | 'RAIL';

export function normalizeMode(mode?: string | null): TransportModeKey {
  const m = String(mode ?? '').toUpperCase();
  if (m === 'AIR' || m === 'FLIGHT' || m === 'AVIATION') return 'AIR';
  if (m === 'ROAD' || m === 'TRUCK' || m === 'HIGHWAY') return 'ROAD';
  if (m === 'RAIL' || m === 'TRAIN') return 'RAIL';
  return 'SEA';
}

export function buildGraticuleGeoJson(): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (let lon = -180; lon <= 180; lon += 30) {
    const coords: [number, number][] = [];
    for (let lat = -85; lat <= 85; lat += 5) coords.push([lon, lat]);
    features.push({
      type: 'Feature',
      properties: { kind: 'meridian' },
      geometry: { type: 'LineString', coordinates: coords },
    });
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const coords: [number, number][] = [];
    for (let lon = -180; lon <= 180; lon += 5) coords.push([lon, lat]);
    features.push({
      type: 'Feature',
      properties: { kind: 'parallel' },
      geometry: { type: 'LineString', coordinates: coords },
    });
  }
  return { type: 'FeatureCollection', features };
}

export function computeSolarTerminator(date: Date = new Date()): GeoJSON.Feature<GeoJSON.Polygon> {
  const start = new Date(Date.UTC(date.getUTCFullYear(), 0, 0));
  const diff = date.getTime() - start.getTime();
  const dayOfYear = diff / (1000 * 60 * 60 * 24);

  const declDeg = -23.44 * Math.cos(((2 * Math.PI) / 365) * (dayOfYear + 10));
  const declRad = (declDeg * Math.PI) / 180;
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const subsolarLon = -15 * (utcHours - 12);

  const nightSideNorth = declDeg < 0;
  const ring: [number, number][] = [];

  for (let lon = -180; lon <= 180; lon += 4) {
    const hourAngleRad = ((lon - subsolarLon) * Math.PI) / 180;
    const tanDec = Math.tan(declRad);
    const latRad = Math.atan(-Math.cos(hourAngleRad) / (Math.abs(tanDec) < 1e-4 ? 1e-4 : tanDec));
    const latDeg = Math.max(-85, Math.min(85, (latRad * 180) / Math.PI));
    ring.push([lon, latDeg]);
  }

  const poleLat = nightSideNorth ? 89 : -89;
  ring.push([180, poleLat]);
  ring.push([-180, poleLat]);
  ring.push(ring[0]);

  return {
    type: 'Feature',
    properties: { layer: 'solar_terminator' },
    geometry: { type: 'Polygon', coordinates: [ring] },
  };
}

export function interpolateAlongPolyline(
  coords: [number, number][],
  t: number
): { lng: number; lat: number; heading: number } | null {
  if (!coords || coords.length === 0) return null;
  if (coords.length === 1) return { lng: coords[0][0], lat: coords[0][1], heading: 0 };

  const clamped = Math.max(0, Math.min(1, t));
  const segLengths: number[] = [];
  let total = 0;

  for (let i = 0; i < coords.length - 1; i++) {
    const dx = coords[i + 1][0] - coords[i][0];
    const dy = coords[i + 1][1] - coords[i][1];
    const len = Math.hypot(dx, dy);
    segLengths.push(len);
    total += len;
  }

  if (total === 0) return { lng: coords[0][0], lat: coords[0][1], heading: 0 };

  let target = clamped * total;
  for (let i = 0; i < segLengths.length; i++) {
    const len = segLengths[i];
    if (target <= len || i === segLengths.length - 1) {
      const f = len > 0 ? target / len : 0;
      const p0 = coords[i];
      const p1 = coords[i + 1];
      const lng = p0[0] + (p1[0] - p0[0]) * f;
      const lat = p0[1] + (p1[1] - p0[1]) * f;
      const heading = (Math.atan2(p1[0] - p0[0], p1[1] - p0[1]) * 180) / Math.PI;
      return { lng, lat, heading };
    }
    target -= len;
  }
  const last = coords[coords.length - 1];
  return { lng: last[0], lat: last[1], heading: 0 };
}
