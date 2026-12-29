import { describe, expect, it } from 'vitest';
import { formatRationaleInr } from './RouteAlternativesPanel';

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
