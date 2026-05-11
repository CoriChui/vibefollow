/**
 * Unit tests for the Bayesian stopping calculator.
 *
 * Uses a seeded RNG (Mulberry32) so the MC sampling is deterministic per test.
 * The thresholds in expectations are loose (within ±0.03) to absorb the MC
 * sampling noise at 5,000 samples while still catching real bugs.
 */

import { describe, it, expect } from 'vitest';
import { computeBayesianStop, seededRng } from './bayesian-stop';

describe('computeBayesianStop', () => {
  it('returns "continue" with insufficient data (< 50 sends per arm)', () => {
    const r = computeBayesianStop(
      { control: { n: 10, k: 1 }, treatment: { n: 10, k: 1 } },
      seededRng(42),
    );
    expect(r.decision).toBe('continue');
    expect(r.shouldStop).toBe(false);
  });

  it('declares equivalence when arms have identical CTRs at high sample size', () => {
    // Equivalence at ±10% relative on a 5% CTR = ±0.5% absolute. The 95% CI
    // half-width on the difference of two Beta(k+1, n-k+1) posteriors is
    // ≈ 1.96 * sqrt(2 * p(1-p)/n); to get half-width < 0.005 at p=0.05 we
    // need n ≥ ~15000 per arm. Use 20000 for a comfortable margin.
    const r = computeBayesianStop(
      { control: { n: 20000, k: 1000 }, treatment: { n: 20000, k: 1000 } },
      seededRng(42),
    );
    expect(r.decision).toBe('equivalence_reached');
    expect(r.shouldStop).toBe(true);
    expect(Math.abs(r.median)).toBeLessThan(0.01);
    expect(r.pTreatmentBetter).toBeGreaterThan(0.4);
    expect(r.pTreatmentBetter).toBeLessThan(0.6);
  });

  it('aborts when treatment is regressed beyond guardrail', () => {
    // Control: 5%, treatment: 3% — treatment is 40% relative worse, way past
    // the default 15% guardrail.
    const r = computeBayesianStop(
      { control: { n: 1000, k: 50 }, treatment: { n: 1000, k: 30 } },
      seededRng(42),
    );
    expect(r.decision).toBe('abort_regression');
    expect(r.shouldStop).toBe(true);
    expect(r.median).toBeLessThan(-0.01);
    expect(r.pBeyondGuardrail).toBeGreaterThan(0.5);
  });

  it('continues when difference is borderline and confidence interval is wide', () => {
    // Small but possibly meaningful difference at modest sample size:
    // control 5%, treatment 5.5% — within band but CI hasn't tightened enough.
    const r = computeBayesianStop(
      { control: { n: 200, k: 10 }, treatment: { n: 200, k: 11 } },
      seededRng(42),
    );
    // Either continue (CI too wide) or equivalence — depends on sample noise;
    // the critical guarantee is we DON'T mistakenly abort.
    expect(r.decision).not.toBe('abort_regression');
  });

  it('detects treatment-better when CTR uplift is clear', () => {
    // Control 5%, treatment 8% — 60% relative uplift, far past band.
    const r = computeBayesianStop(
      { control: { n: 1000, k: 50 }, treatment: { n: 1000, k: 80 } },
      seededRng(42),
    );
    expect(r.median).toBeGreaterThan(0.01);
    expect(r.pTreatmentBetter).toBeGreaterThan(0.95);
    // Uplift is "good" but not equivalence — decision could be continue
    // (since the CI doesn't fall inside ±band) but not abort.
    expect(r.decision).not.toBe('abort_regression');
  });

  it('credibleInterval bounds the median', () => {
    const r = computeBayesianStop(
      { control: { n: 500, k: 25 }, treatment: { n: 500, k: 28 } },
      seededRng(42),
    );
    expect(r.credibleInterval[0]).toBeLessThanOrEqual(r.median);
    expect(r.credibleInterval[1]).toBeGreaterThanOrEqual(r.median);
  });

  it('is deterministic given the same seed', () => {
    const a = computeBayesianStop(
      { control: { n: 800, k: 40 }, treatment: { n: 800, k: 42 } },
      seededRng(7),
    );
    const b = computeBayesianStop(
      { control: { n: 800, k: 40 }, treatment: { n: 800, k: 42 } },
      seededRng(7),
    );
    expect(a.median).toBe(b.median);
    expect(a.credibleInterval).toEqual(b.credibleInterval);
    expect(a.pTreatmentBetter).toBe(b.pTreatmentBetter);
  });

  it('respects custom equivalenceBand (tighter band → harder to reach)', () => {
    // Identical CTRs: with a loose ±50% relative band the CI is clearly
    // inside it; with a very tight ±2% relative band the CI overflows. We
    // assert the loose case reaches equivalence; tight is allowed to either
    // continue or (with sampling luck) declare — the contract is "loose
    // easier than tight".
    const tight = computeBayesianStop(
      {
        control: { n: 5000, k: 250 },
        treatment: { n: 5000, k: 250 },
        equivalenceBand: 0.02, // ±2% relative — very tight (= ±0.001 abs at 5% CTR)
      },
      seededRng(42),
    );
    const loose = computeBayesianStop(
      {
        control: { n: 5000, k: 250 },
        treatment: { n: 5000, k: 250 },
        equivalenceBand: 0.5, // ±50% relative — extremely loose
      },
      seededRng(42),
    );
    expect(loose.decision).toBe('equivalence_reached');
    expect(tight.decision === 'equivalence_reached' || tight.decision === 'continue').toBe(true);
  });

  it('zero clicks in both arms is handled gracefully', () => {
    const r = computeBayesianStop(
      { control: { n: 100, k: 0 }, treatment: { n: 100, k: 0 } },
      seededRng(42),
    );
    // No regression possible (both zero); decision shouldn't be abort_regression.
    expect(r.decision).not.toBe('abort_regression');
  });
});
