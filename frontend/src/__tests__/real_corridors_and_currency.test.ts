import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  DEFAULT_USD_INR,
  usdInrRate,
  usdToInr,
  formatInrCompact,
  formatInr,
  formatUsdAsInr,
  formatCo2,
  formatPct,
  formatCount,
} from '@/lib/format/inr';
import {
  deriveOnTime,
  deriveExposure,
  deriveAtRisk,
  deriveScope3,
  deriveKpiSet,
} from '@/lib/analytics/kpi';
import { DEFAULT_ACTIVE_LAYERS, type LayerToggleKey } from '@/types/panels';
import { getProvenanceConfig, getProvenanceChipConfig } from '@/components/ProvenanceBadge';
import {
  buildSSEUrl,
  fetchStreamTicket,
  parsePositionPayload,
} from '@/hooks/useSSEPositions';

describe('Real Corridors, FX INR, CO2, Provenance & Layer Parity', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe('FX USD->INR = 95.8 & en-IN Formatting', () => {
    it('pins DEFAULT_USD_INR = 95.8 and converts consistently', () => {
      expect(DEFAULT_USD_INR).toBe(95.8);
      vi.stubEnv('NEXT_PUBLIC_USD_INR', '');
      expect(usdInrRate()).toBe(95.8);
      expect(usdToInr(1000)).toBeCloseTo(95_800, 5);
      expect(formatUsdAsInr(1000)).toBe('₹95,800');
      expect(formatUsdAsInr(10_000)).toBe('₹9.58 L');
      expect(formatUsdAsInr(150_000)).toBe('₹1.44 Cr');
    });

    it('matches Intl.NumberFormat en-IN digit grouping for whole INR amounts', () => {
      const enIn = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
      for (const sample of [0, 850, 8200, 95800, 1428000, 14280000]) {
        expect(formatInr(sample)).toBe(`₹${enIn.format(sample)}`);
      }
    });

    it('formats CO2 across kg, t, and kt thresholds', () => {
      expect(formatCo2(0)).toBe('0 kg');
      expect(formatCo2(842.4)).toBe('842 kg');
      expect(formatCo2(12_460)).toBe('12.5 t');
      expect(formatCo2(1_450_000)).toBe('1.45 kt');
    });
  });

  describe('Provenance & Non-Coercion (NaN/null -> —, never silent 0)', () => {
    it('renders em-dash (—) for NaN, Infinity, null, and undefined metrics', () => {
      expect(formatInrCompact(Number.NaN)).toBe('—');
      expect(formatInrCompact(Number.POSITIVE_INFINITY)).toBe('—');
      expect(formatInr(Number.NaN)).toBe('—');
      expect(formatCo2(Number.NaN)).toBe('—');
      expect(formatCo2(Number.NEGATIVE_INFINITY)).toBe('—');
      expect(formatPct(null)).toBe('—');
      expect(formatPct(undefined)).toBe('—');
      expect(formatPct(Number.NaN)).toBe('—');
      expect(formatCount(Number.NaN)).toBe('—');
    });

    it('does not coerce empty/null analytics payloads into 0% or 0 at-risk', () => {
      const onTimeEmpty = deriveOnTime({ rows: [], provenance: 'DERIVED' });
      expect(onTimeEmpty.available).toBe(false);
      expect(onTimeEmpty.value).toBeNull();
      expect(onTimeEmpty.display).toBe('—');

      const atRiskNull = deriveAtRisk(null);
      expect(atRiskNull.available).toBe(false);
      expect(atRiskNull.value).toBeNull();
      expect(atRiskNull.display).toBe('—');

      const exposureNull = deriveExposure(null);
      expect(exposureNull.available).toBe(false);
      expect(exposureNull.value).toBeNull();
      expect(exposureNull.display).toBe('—');

      const scope3Empty = deriveScope3({ rows: [], route_breakdown: {}, provenance: 'DERIVED' });
      expect(scope3Empty.available).toBe(false);
      expect(scope3Empty.value).toBeNull();
      expect(scope3Empty.display).toBe('—');

      const set = deriveKpiSet({ sla: null, financial: null, esg: null, summary: null });
      expect(set.onTime.display).toBe('—');
      expect(set.exposure.display).toBe('—');
      expect(set.atRisk.display).toBe('—');
      expect(set.scope3.display).toBe('—');
    });

    it('skips NaN CO2 entries rather than poisoning fleet Scope-3 sum to NaN', () => {
      const k = deriveScope3({
        rows: [
          {
            shipment_id: 'S-1',
            mode: 'SEA',
            kg_co2: Number.NaN,
            kg_co2e_per_container: 0,
            vs_air_co2_saving_pct: null,
            vs_air_freight_delta_pct: null,
          },
          {
            shipment_id: 'S-2',
            mode: 'AIR',
            kg_co2: 2500,
            kg_co2e_per_container: 2500,
            vs_air_co2_saving_pct: null,
            vs_air_freight_delta_pct: null,
          },
        ],
        route_breakdown: { SEA: 1, AIR: 1 },
        provenance: 'DERIVED',
      });
      expect(k.value).toBe(2500);
      expect(formatCo2(k.value!)).toBe('2.5 t');
    });

    it('preserves honest provenance badges (never upgrades MOCK/SIMULATED/undefined to REAL)', () => {
      expect(getProvenanceConfig('REAL').label).toBe('REAL');
      expect(getProvenanceConfig('CALIBRATED').label).toBe('CALIBRATED');
      expect(getProvenanceConfig('REPLAYED').label).toBe('DERIVED');
      expect(getProvenanceConfig('DERIVED').label).toBe('DERIVED');
      expect(getProvenanceConfig('SIMULATED').label).toBe('SIMULATED');
      expect(getProvenanceConfig('MOCK').label).toBe('SIMULATED');
      expect(getProvenanceConfig(undefined).label).toBe('SIMULATED');

      expect(getProvenanceChipConfig('SIMULATED').borderStyle).toBe('dashed');
      expect(getProvenanceChipConfig('REAL').borderStyle).toBe('solid');
    });
  });

  describe('8-Toggle LayerPanel DEFAULT_ACTIVE_LAYERS & Real-Corridor SSE Contract', () => {
    it('defines all 8 LayerPanel toggles with exact parity defaults', () => {
      const expectedKeys: LayerToggleKey[] = [
        'maritime',
        'routes',
        'ports',
        'active_ports_only',
        'disruptions',
        'flights',
        'weather',
        'day_night',
      ];
      expect(Object.keys(DEFAULT_ACTIVE_LAYERS).sort()).toEqual([...expectedKeys].sort());
      expect(DEFAULT_ACTIVE_LAYERS).toEqual({
        maritime: true,
        routes: true,
        ports: true,
        active_ports_only: true,
        disruptions: true,
        weather: false,
        flights: false,
        day_night: false,
      });
    });

    it('rejects non-finite coordinates in SSE telemetry and authenticates SSE via single-use ticket (never JWT in query)', async () => {
      const { updatedMap, hasChanges } = parsePositionPayload(
        JSON.stringify([
          { asset_id: 'bad-1', lat: Number.NaN, lon: 103.8 },
          { asset_id: 'bad-2', lat: 'not-a-num', lon: 10.0 },
          { asset_id: 'real-vessel-9', asset_type: 'SEA', latitude: 1.26, longitude: 103.82, provenance: 'REAL' },
        ])
      );
      expect(hasChanges).toBe(true);
      expect(Object.keys(updatedMap)).toEqual(['real-vessel-9']);
      expect(updatedMap['real-vessel-9'].provenance).toBe('REAL');

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ ticket: 'single-use-ticket-77', expires_in: 60 }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const ticket = await fetchStreamTicket('http://127.0.0.1:8000', 'secret-jwt-never-in-url');
      const sseUrl = buildSSEUrl('http://127.0.0.1:8000', ticket);
      expect(sseUrl).toBe('http://127.0.0.1:8000/api/map/positions/stream?ticket=single-use-ticket-77');
      expect(sseUrl).not.toContain('secret-jwt-never-in-url');
    });
  });
});
