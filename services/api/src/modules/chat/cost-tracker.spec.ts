/**
 * Unit tests for CostTracker.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { CostTracker } from './cost-tracker.js';

describe('CostTracker', () => {
  let tracker: CostTracker;

  beforeEach(() => {
    tracker = new CostTracker();
  });

  const HAIKU_MODEL = 'claude-haiku-4-5-20251022';

  describe('Haiku 4.5 pricing math', () => {
    it('computes input token cost correctly', () => {
      // 1_000_000 input tokens × $0.25/MTok = 0.25 USD = 250_000 micro-USD
      const cost = tracker.compute({
        inputTokens: 1_000_000,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        model: HAIKU_MODEL,
      });
      expect(cost).toBe(250_000);
    });

    it('computes output token cost correctly', () => {
      // 1_000_000 output tokens × $1.25/MTok = 1.25 USD = 1_250_000 micro-USD
      const cost = tracker.compute({
        inputTokens: 0,
        outputTokens: 1_000_000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        model: HAIKU_MODEL,
      });
      expect(cost).toBe(1_250_000);
    });

    it('computes cache-read discount correctly (90% cheaper than input)', () => {
      // 1_000_000 cache-read tokens × $0.025/MTok = 0.025 USD = 25_000 micro-USD
      const cacheReadCost = tracker.compute({
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 1_000_000,
        cacheWriteTokens: 0,
        model: HAIKU_MODEL,
      });
      expect(cacheReadCost).toBe(25_000);

      // Cache-read should be 90% cheaper than input (0.025 vs 0.25)
      const inputCost = tracker.compute({
        inputTokens: 1_000_000,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        model: HAIKU_MODEL,
      });
      expect(cacheReadCost).toBe(Math.round(inputCost * 0.1));
    });

    it('computes cache-write premium correctly', () => {
      // 1_000_000 cache-write tokens × $0.30/MTok = 0.30 USD = 300_000 micro-USD
      const cost = tracker.compute({
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 1_000_000,
        model: HAIKU_MODEL,
      });
      expect(cost).toBe(300_000);
    });

    it('aggregates all token types correctly', () => {
      // input: 10_000 × 0.25 = 2_500
      // output: 5_000 × 1.25 = 6_250
      // cache-read: 20_000 × 0.025 = 500
      // cache-write: 8_000 × 0.30 = 2_400
      // total = 11_650
      const cost = tracker.compute({
        inputTokens: 10_000,
        outputTokens: 5_000,
        cacheReadTokens: 20_000,
        cacheWriteTokens: 8_000,
        model: HAIKU_MODEL,
      });
      expect(cost).toBe(11_650);
    });

    it('rounds to nearest micro-USD (integer)', () => {
      // Fractional result: 1 input token × 0.25 = 0.25 → rounds to 0
      const cost = tracker.compute({
        inputTokens: 1,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        model: HAIKU_MODEL,
      });
      expect(Number.isInteger(cost)).toBe(true);
      expect(cost).toBe(0); // 0.25 rounds to 0
    });

    it('returns 0 for all-zero input', () => {
      const cost = tracker.compute({
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        model: HAIKU_MODEL,
      });
      expect(cost).toBe(0);
    });

    it('rounds 4-token input to 1 micro-USD', () => {
      // 4 tokens × 0.25 = 1.0 → rounds to 1
      const cost = tracker.compute({
        inputTokens: 4,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        model: HAIKU_MODEL,
      });
      expect(cost).toBe(1);
    });
  });
});
