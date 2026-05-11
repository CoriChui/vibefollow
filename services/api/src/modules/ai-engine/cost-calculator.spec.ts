/**
 * Cost-calculator unit tests.
 *
 * Pure functions — exhaustive coverage of the rate math + edge cases.
 */

import { computeCacheHitRatio, computeCostMicroUsd, MODEL_RATES } from './cost-calculator.js';

const SONNET = 'claude-sonnet-4-5-20250929';
const HAIKU = 'claude-haiku-4-5-20251001';

describe('computeCostMicroUsd', () => {
  it('returns 0 for unknown models (does not throw — soft fail)', () => {
    expect(
      computeCostMicroUsd('claude-future-9000', {
        inputTokens: 100,
        outputTokens: 100,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
      }),
    ).toBe(0);
  });

  it('computes Sonnet input-only cost correctly', () => {
    // 1000 input tokens × $3/M = $0.003 = 3000 µUSD
    const cost = computeCostMicroUsd(SONNET, {
      inputTokens: 1000,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    });
    expect(cost).toBe(3000);
  });

  it('computes Sonnet output-only cost correctly', () => {
    // 200 output tokens × $15/M = $0.003 = 3000 µUSD
    const cost = computeCostMicroUsd(SONNET, {
      inputTokens: 0,
      outputTokens: 200,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    });
    expect(cost).toBe(3000);
  });

  it('computes typical draft cost (Sonnet, 600 in + 250 out, no cache)', () => {
    // 600 × $3/M + 250 × $15/M = $0.0018 + $0.00375 = $0.00555 → 5550 µUSD
    const cost = computeCostMicroUsd(SONNET, {
      inputTokens: 600,
      outputTokens: 250,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    });
    expect(cost).toBe(5550);
  });

  it('cache write (1h TTL) costs 2× input rate', () => {
    // 1000 cache-write tokens at $3/M × 2 = $0.006 = 6000 µUSD
    const cost = computeCostMicroUsd(SONNET, {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 1000,
    });
    expect(cost).toBe(6000);
  });

  it('cache write (5m TTL) costs 1.25× input rate', () => {
    // 1000 × $3/M × 1.25 = $0.00375 = 3750 µUSD
    const cost = computeCostMicroUsd(
      SONNET,
      {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 1000,
      },
      'ephemeral_5m',
    );
    expect(cost).toBe(3750);
  });

  it('cache read costs 0.1× input rate (90% discount)', () => {
    // 10000 cache-read tokens at $3/M × 0.1 = $0.003 = 3000 µUSD
    const cost = computeCostMicroUsd(SONNET, {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 10000,
      cacheCreationInputTokens: 0,
    });
    expect(cost).toBe(3000);
  });

  it('computes the realistic cohort-tick scenario (first call writes cache)', () => {
    // System prompt 4000 tokens cached + 400 per-cohort delta + 250 output.
    // First call: 4000 cache_creation + 400 input + 250 output.
    // Sonnet rates.
    const cost = computeCostMicroUsd(SONNET, {
      inputTokens: 400,
      outputTokens: 250,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 4000,
    });
    // 400 × 3 / M = 1200 µUSD
    // 4000 × 3 × 2 / M = 24000 µUSD (cache write at 1h TTL)
    // 250 × 15 / M = 3750 µUSD
    // Total: 28950 µUSD
    expect(cost).toBe(28950);
  });

  it('computes the realistic cohort-tick scenario (subsequent call reads cache)', () => {
    // Subsequent calls: 4000 cache_read + 400 input + 250 output.
    const cost = computeCostMicroUsd(SONNET, {
      inputTokens: 400,
      outputTokens: 250,
      cacheReadInputTokens: 4000,
      cacheCreationInputTokens: 0,
    });
    // 400 × 3 / M = 1200 µUSD
    // 4000 × 3 × 0.1 / M = 1200 µUSD
    // 250 × 15 / M = 3750 µUSD
    // Total: 6150 µUSD (vs 28950 for the first call ≈ 79% cheaper)
    expect(cost).toBe(6150);
  });

  it('Haiku is ≈3× cheaper than Sonnet for the same usage', () => {
    const usage = {
      inputTokens: 600,
      outputTokens: 250,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    };
    const sonnet = computeCostMicroUsd(SONNET, usage);
    const haiku = computeCostMicroUsd(HAIKU, usage);
    expect(sonnet / haiku).toBeCloseTo(3, 0);
  });

  it('handles all zero usage (sanity)', () => {
    expect(
      computeCostMicroUsd(SONNET, {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
      }),
    ).toBe(0);
  });
});

describe('computeCacheHitRatio', () => {
  it('returns null when there is no input at all', () => {
    expect(
      computeCacheHitRatio({
        inputTokens: 0,
        outputTokens: 0,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 1000, // doesn't count as denominator
      }),
    ).toBeNull();
  });

  it('returns 0 when no cache reads (full cold miss)', () => {
    expect(
      computeCacheHitRatio({
        inputTokens: 1000,
        outputTokens: 0,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
      }),
    ).toBe(0);
  });

  it('returns 1 when input is fully cached', () => {
    expect(
      computeCacheHitRatio({
        inputTokens: 0,
        outputTokens: 0,
        cacheReadInputTokens: 4000,
        cacheCreationInputTokens: 0,
      }),
    ).toBe(1);
  });

  it('returns the expected ratio for the cohort-tick second call', () => {
    // 4000 cache_read + 400 input → 4000 / 4400 = 0.909…
    expect(
      computeCacheHitRatio({
        inputTokens: 400,
        outputTokens: 0,
        cacheReadInputTokens: 4000,
        cacheCreationInputTokens: 0,
      }),
    ).toBeCloseTo(0.909, 2);
  });

  it('excludes cache_creation tokens from denominator', () => {
    // Cache-write happens on first call; it's a one-time write cost, not a
    // hit/miss signal. The denominator must not include it.
    expect(
      computeCacheHitRatio({
        inputTokens: 400,
        outputTokens: 0,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 4000,
      }),
    ).toBe(0); // 0 / 400 = 0, not 0 / 4400
  });
});

describe('MODEL_RATES sanity', () => {
  it('every entry has positive input + output rates', () => {
    for (const [model, rates] of Object.entries(MODEL_RATES)) {
      expect(rates.inputUsdPerM).toBeGreaterThan(0);
      expect(rates.outputUsdPerM).toBeGreaterThan(0);
      // Sanity: output rate is always ≥ input rate for Anthropic models.
      expect(rates.outputUsdPerM).toBeGreaterThanOrEqual(rates.inputUsdPerM);
      // Note: model identifier should look like a Claude model.
      expect(model).toMatch(/^claude-/);
    }
  });
});
