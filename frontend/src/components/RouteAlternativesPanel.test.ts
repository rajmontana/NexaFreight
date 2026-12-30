import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRationaleInr, requestRoutePlans } from './RouteAlternativesPanel';
import { apiFetch } from '@/lib/nexafreight/client';

vi.mock('@/lib/nexafreight/client', () => ({
  apiFetch: vi.fn(),
}));

const mockedApiFetch = vi.mocked(apiFetch);

beforeEach(() => {
  mockedApiFetch.mockReset();
  mockedApiFetch.mockResolvedValue({ routes: [] });
});

describe('formatRationaleInr', () => {
  it('converts backend USD mistakenly labeled with ₹ into formatted INR', () => {
    const out = formatRationaleInr({
      total_cost_usd: 5696.43,
      rationale:
        'Recommended (cost-optimal): SEA route. Cost ₹5,696 · 90h · 180 kg CO₂ · Reliability 92%',
    });
    expect(out).toBe(
      'Recommended (cost-optimal): SEA route. Cost ₹5,45,718 · 90h · 180 kg CO₂ · Reliability 92%'
    );
  });

  it('converts $ USD values in rationale into INR', () => {
    const out = formatRationaleInr({
      total_cost_usd: 1000,
      rationale: 'Alternative #2 (AIR): Cost $1,000 · 12h · 900 kg CO₂',
    });
    expect(out).toBe('Alternative #2 (AIR): Cost ₹95,800 · 12h · 900 kg CO₂');
  });

  it('does not double-convert if rationale is already in INR', () => {
    const out = formatRationaleInr({
      total_cost_usd: 5696.43,
      rationale: 'Recommended (cost-optimal): SEA route. Cost ₹5,45,718 · 90h',
    });
    expect(out).toBe('Recommended (cost-optimal): SEA route. Cost ₹5,45,718 · 90h');
  });

  it('handles empty or non-matching rationale safely', () => {
    expect(formatRationaleInr({ total_cost_usd: 500, rationale: '' })).toBe('');
    expect(formatRationaleInr({ total_cost_usd: 500, rationale: 'No cost token here' })).toBe(
      'No cost token here'
    );
  });
});

describe('requestRoutePlans', () => {
  it('uses read-only GET even for OPERATOR/ADMIN on passive load', async () => {
    await requestRoutePlans('ship-1', 'ALL', true, false);
    expect(mockedApiFetch).toHaveBeenCalledTimes(1);
    expect(mockedApiFetch).toHaveBeenCalledWith('/api/plan', {
      method: 'GET',
      params: { shipment_id: 'ship-1' },
    });
  });

  it('uses POST only when forceCompute is true and user can plan', async () => {
    await requestRoutePlans('ship-1', 'ALTERNATIVE', true, true);
    expect(mockedApiFetch).toHaveBeenCalledTimes(1);
    expect(mockedApiFetch).toHaveBeenCalledWith('/api/plan', {
      method: 'POST',
      body: { shipment_id: 'ship-1', plan_type: 'ALTERNATIVE' },
    });
  });

  it('stays GET when forceCompute is true for read-only viewer', async () => {
    await requestRoutePlans('ship-1', 'ALL', false, true);
    expect(mockedApiFetch).toHaveBeenCalledTimes(1);
    expect(mockedApiFetch).toHaveBeenCalledWith('/api/plan', {
      method: 'GET',
      params: { shipment_id: 'ship-1' },
    });
  });
});
