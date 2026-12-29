import { NextRequest, NextResponse } from 'next/server';
import { lookupAirport, lookupAirportAsync, type Airport } from '@/lib/airports';
import { stealthFetch } from '@/lib/stealthFetch';

export const maxDuration = 15;

interface CachedRouteEntry {
  data: Record<string, unknown> & { found?: boolean; origin?: Airport; destination?: Airport };
  ts: number;
}

const routeCache = new Map<string, CachedRouteEntry>();
const CACHE_HIT_TTL = 30 * 60 * 1000;
const CACHE_MISS_TTL = 2 * 60 * 1000;
const FETCH_TIMEOUT = 4000;

const cooldowns: Record<string, number> = {};
const COOLDOWN_MS = 3 * 60 * 1000;

function isCooledDown(src: string): boolean {
  return (cooldowns[src] || 0) > Date.now();
}
function setCooldown(src: string) {
  cooldowns[src] = Date.now() + COOLDOWN_MS;
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function greatCirclePoints(
  lat1: number, lng1: number, lat2: number, lng2: number, n = 72
): [number, number][] {
  const toR = (d: number) => d * Math.PI / 180;
  const toD = (r: number) => r * 180 / Math.PI;
  const phi1 = toR(lat1), lambda1 = toR(lng1), phi2 = toR(lat2), lambda2 = toR(lng2);
  const d = 2 * Math.asin(Math.sqrt(
    Math.sin((phi2 - phi1) / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin((lambda2 - lambda1) / 2) ** 2
  ));
  if (d < 1e-10) return [[lng1, lat1], [lng2, lat2]];
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(phi1) * Math.cos(lambda1) + B * Math.cos(phi2) * Math.cos(lambda2);
    const y = A * Math.cos(phi1) * Math.sin(lambda1) + B * Math.cos(phi2) * Math.sin(lambda2);
    const z = A * Math.sin(phi1) + B * Math.sin(phi2);
    pts.push([toD(Math.atan2(y, x)), toD(Math.atan2(z, Math.sqrt(x * x + y * y)))]);
  }
  return pts;
}

function estimateTimes(
  oLat: number, oLng: number, dLat: number, dLng: number,
  cLat: number, cLng: number, speedKt: number | null
) {
  const total = haversineKm(oLat, oLng, dLat, dLng);
  const done = haversineKm(oLat, oLng, cLat, cLng);
  const left = haversineKm(cLat, cLng, dLat, dLng);
  const progress = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  const kmh = (speedKt && speedKt > 50) ? speedKt * 1.852 : 800;
  const now = Date.now();
  return {
    departureTime: new Date(now - (done / kmh) * 3600000).toISOString(),
    arrivalTime: new Date(now + (left / kmh) * 3600000).toISOString(),
    progress,
  };
}

interface RawAirportMeta {
  latitude?: string | number;
  longitude?: string | number;
  iata_code?: string;
  icao_code?: string;
  name?: string;
  municipality?: string;
  country_iso_name?: string;
}

async function resolveAirports(
  oCode: string | null | undefined,
  dCode: string | null | undefined,
  adsbO?: RawAirportMeta,
  adsbD?: RawAirportMeta,
): Promise<{ origin: Airport; destination: Airport } | null> {
  if (!oCode || !dCode) return null;
  if (oCode === dCode) return null;

  let origin = lookupAirport(oCode) || await lookupAirportAsync(oCode);
  let dest = lookupAirport(dCode) || await lookupAirportAsync(dCode);

  if (!origin && adsbO?.latitude && adsbO?.longitude) {
    origin = {
      iata: adsbO.iata_code || '', icao: adsbO.icao_code || oCode,
      name: adsbO.name || oCode, city: adsbO.municipality || '',
      country: adsbO.country_iso_name || '',
      lat: parseFloat(String(adsbO.latitude)), lng: parseFloat(String(adsbO.longitude)),
    };
  }
  if (!dest && adsbD?.latitude && adsbD?.longitude) {
    dest = {
      iata: adsbD.iata_code || '', icao: adsbD.icao_code || dCode,
      name: adsbD.name || dCode, city: adsbD.municipality || '',
      country: adsbD.country_iso_name || '',
      lat: parseFloat(String(adsbD.latitude)), lng: parseFloat(String(adsbD.longitude)),
    };
  }

  if (!origin || !dest) return null;
  if (!isFinite(origin.lat) || !isFinite(origin.lng) || !isFinite(dest.lat) || !isFinite(dest.lng)) return null;
  if (origin.lat === dest.lat && origin.lng === dest.lng) return null;
  return { origin, destination: dest };
}

async function fromAdsbdb(callsign: string): Promise<{ origin: Airport; destination: Airport }> {
  if (isCooledDown('adsbdb')) throw new Error('adsbdb cooled down');
  const res = await stealthFetch(
    `https://api.adsbdb.com/v0/callsign/${encodeURIComponent(callsign)}`,
    { signal: AbortSignal.timeout(FETCH_TIMEOUT) },
  );
  if (res.status === 429) { setCooldown('adsbdb'); throw new Error('adsbdb 429'); }
  if (!res.ok) throw new Error(`adsbdb ${res.status}`);
  const data = await res.json();
  const route = data?.response?.flightroute;
  if (!route?.origin || !route?.destination) throw new Error('adsbdb: no route');
  const pair = await resolveAirports(
    route.origin.icao_code || route.origin.iata_code,
    route.destination.icao_code || route.destination.iata_code,
    route.origin, route.destination,
  );
  if (!pair) throw new Error('adsbdb: unresolved');
  return pair;
}

async function fromHexdb(callsign: string): Promise<{ origin: Airport; destination: Airport }> {
  if (isCooledDown('hexdb')) throw new Error('hexdb cooled down');
  const res = await stealthFetch(
    `https://hexdb.io/api/v1/route/callsign/${encodeURIComponent(callsign)}`,
    { signal: AbortSignal.timeout(FETCH_TIMEOUT) },
  );
  if (res.status === 429) { setCooldown('hexdb'); throw new Error('hexdb 429'); }
  if (!res.ok) throw new Error(`hexdb ${res.status}`);
  const data = await res.json();
  let oCode: string | null = null, dCode: string | null = null;
  if (data.route && typeof data.route === 'string' && data.route.includes('-')) {
    const parts = data.route.split('-');
    oCode = parts[0]?.trim(); dCode = parts[parts.length - 1]?.trim();
  } else if (data.origin && data.destination) {
    oCode = data.origin; dCode = data.destination;
  }
  const pair = await resolveAirports(oCode, dCode);
  if (!pair) throw new Error('hexdb: unresolved');
  return pair;
}

async function fromAirplanesLive(icao24: string, callsign: string): Promise<{ origin: Airport; destination: Airport }> {
  if (!icao24 && !callsign) throw new Error('no identifier');
  const url = icao24
    ? `https://api.airplanes.live/v2/hex/${encodeURIComponent(icao24)}`
    : `https://api.airplanes.live/v2/callsign/${encodeURIComponent(callsign)}`;
  if (isCooledDown('airplaneslive')) throw new Error('airplaneslive cooled down');
  const res = await stealthFetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
  if (res.status === 429) { setCooldown('airplaneslive'); throw new Error('airplaneslive 429'); }
  if (!res.ok) throw new Error(`airplaneslive ${res.status}`);
  const data = await res.json();
  const ac = data?.ac?.[0];
  if (!ac) throw new Error('airplaneslive: no ac');

  let oCode: string | null = null;
  let dCode: string | null = null;
  let oData: RawAirportMeta | undefined;
  let dData: RawAirportMeta | undefined;

  if (ac.oDB?.icao && ac.dDB?.icao) {
    oCode = ac.oDB.icao; dCode = ac.dDB.icao;
    if (ac.oDB.lat && ac.oDB.lon) {
      oData = { latitude: ac.oDB.lat, longitude: ac.oDB.lon, name: ac.oDB.name, municipality: ac.oDB.city, country_iso_name: ac.oDB.country, iata_code: ac.oDB.iata || '', icao_code: ac.oDB.icao };
    }
    if (ac.dDB.lat && ac.dDB.lon) {
      dData = { latitude: ac.dDB.lat, longitude: ac.dDB.lon, name: ac.dDB.name, municipality: ac.dDB.city, country_iso_name: ac.dDB.country, iata_code: ac.dDB.iata || '', icao_code: ac.dDB.icao };
    }
  } else if (ac.from && ac.to) {
    oCode = ac.from; dCode = ac.to;
  } else if (ac.route && typeof ac.route === 'string' && ac.route.includes('-')) {
    const parts = ac.route.split('-');
    oCode = parts[0]?.trim(); dCode = parts[parts.length - 1]?.trim();
  }

  const pair = await resolveAirports(oCode, dCode, oData, dData);
  if (!pair) throw new Error('airplaneslive: unresolved');
  return pair;
}

export async function GET(req: NextRequest) {
  const authHeader = req.headers.get('authorization') || req.headers.get('x-nexa-token');
  if (!authHeader || (!authHeader.startsWith('Bearer ') && !authHeader.startsWith('Token '))) {
    return NextResponse.json({ error: 'Unauthorized: Authentication required' }, { status: 401 });
  }
  const sp = new URL(req.url).searchParams;
  const callsign = (sp.get('callsign') || '').trim().toUpperCase();
  const icao24 = (sp.get('icao24') || '').trim().toLowerCase();
  const currentLat = parseFloat(sp.get('lat') || '0');
  const currentLng = parseFloat(sp.get('lng') || '0');
  const speedKt = parseFloat(sp.get('speed') || '0') || null;

  if (!callsign) {
    return NextResponse.json({ error: 'callsign required' }, { status: 400 });
  }

  const cacheKey = callsign;
  const cached = routeCache.get(cacheKey);
  if (cached) {
    const ttl = cached.data.found ? CACHE_HIT_TTL : CACHE_MISS_TTL;
    if (Date.now() - cached.ts < ttl) {
      const out = { ...cached.data };
      if (out.found && out.origin && out.destination && currentLat && currentLng) {
        Object.assign(out, estimateTimes(
          out.origin.lat, out.origin.lng, out.destination.lat, out.destination.lng,
          currentLat, currentLng, speedKt,
        ));
      }
      return NextResponse.json(out, {
        headers: { 'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300' },
      });
    }
  }

  let route: { origin: Airport; destination: Airport } | null = null;
  let source = '';

  try {
    const result = await Promise.any([
      fromAdsbdb(callsign).then(r => ({ ...r, _s: 'adsbdb' as const })),
      fromHexdb(callsign).then(r => ({ ...r, _s: 'hexdb' as const })),
      fromAirplanesLive(icao24, callsign).then(r => ({ ...r, _s: 'airplaneslive' as const })),
    ]);
    route = { origin: result.origin, destination: result.destination };
    source = result._s;
  } catch {
    // All sources failed
  }

  if (route && currentLat && currentLng) {
    const { origin, destination } = route;
    const routeDist = haversineKm(origin.lat, origin.lng, destination.lat, destination.lng);
    if (routeDist < 30) {
      route = null;
    } else {
      const distToOrigin = haversineKm(currentLat, currentLng, origin.lat, origin.lng);
      const distToDest = haversineKm(currentLat, currentLng, destination.lat, destination.lng);
      const maxReasonable = routeDist * 1.5;
      if (distToOrigin > maxReasonable && distToDest > maxReasonable) {
        route = null;
      }
    }
  }

  if (!route) {
    const miss = { found: false, callsign, icao24 };
    routeCache.set(cacheKey, { data: miss, ts: Date.now() });
    return NextResponse.json(miss, {
      headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120' },
    });
  }

  const { origin, destination } = route;
  const arc = greatCirclePoints(origin.lat, origin.lng, destination.lat, destination.lng, 72);
  const totalDistanceKm = Math.round(haversineKm(origin.lat, origin.lng, destination.lat, destination.lng));
  const times = (currentLat && currentLng)
    ? estimateTimes(origin.lat, origin.lng, destination.lat, destination.lng, currentLat, currentLng, speedKt)
    : { departureTime: null, arrivalTime: null, progress: 0 };

  const out = {
    found: true, callsign, icao24, source,
    origin: { iata: origin.iata, icao: origin.icao, name: origin.name, city: origin.city, country: origin.country, lat: origin.lat, lng: origin.lng },
    destination: { iata: destination.iata, icao: destination.icao, name: destination.name, city: destination.city, country: destination.country, lat: destination.lat, lng: destination.lng },
    arc, totalDistanceKm, ...times,
  };

  routeCache.set(cacheKey, { data: { ...out, departureTime: null, arrivalTime: null, progress: 0 }, ts: Date.now() });

  if (routeCache.size > 500) {
    const now = Date.now();
    for (const [k, v] of routeCache) {
      if (now - v.ts > CACHE_HIT_TTL * 2) routeCache.delete(k);
    }
  }

  return NextResponse.json(out, {
    headers: { 'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300' },
  });
}
