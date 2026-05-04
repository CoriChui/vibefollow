/**
 * CostTracker — accumulates Anthropic API spend across multiple calls within a
 * single brand-profile capture and enforces a hard cap per capture.
 *
 * Pricing constants for claude-haiku-4-5 (as of May 2026, embedded here because
 * the config.yaml does not list haiku-4-5 pricing):
 *   Input:       $1.00 / Mtok
 *   Output:      $5.00 / Mtok
 *   Cache write: $1.25 / Mtok
 *   Cache read:  $0.10 / Mtok
 */

export class BrandCaptureBudgetExceeded extends Error {
  constructor(
    public readonly totalUsd: number,
    public readonly capUsd: number,
  ) {
    super(`Brand capture budget exceeded: $${totalUsd.toFixed(4)} > cap $${capUsd.toFixed(4)}`);
    this.name = 'BrandCaptureBudgetExceeded';
  }
}

// Pricing per million tokens (USD).
const HAIKU_4_5_PRICING = {
  inputPerMtok: 1.0,
  outputPerMtok: 5.0,
  cacheWritePerMtok: 1.25,
  cacheReadPerMtok: 0.1,
} as const;

export interface CostUsage {
  input?: number;
  output?: number;
  cacheWrite?: number;
  cacheRead?: number;
}

export class CostTracker {
  totalUsd = 0;
  readonly capUsd: number;
  lastSkipReason: string | undefined = undefined;

  constructor(capUsd: number) {
    this.capUsd = capUsd;
  }

  add(usage: CostUsage, model: 'haiku-4-5'): void {
    // model parameter is reserved for future multi-model support
    void model;
    const pricing = HAIKU_4_5_PRICING;

    const inputCost = ((usage.input ?? 0) / 1_000_000) * pricing.inputPerMtok;
    const outputCost = ((usage.output ?? 0) / 1_000_000) * pricing.outputPerMtok;
    const cacheWriteCost = ((usage.cacheWrite ?? 0) / 1_000_000) * pricing.cacheWritePerMtok;
    const cacheReadCost = ((usage.cacheRead ?? 0) / 1_000_000) * pricing.cacheReadPerMtok;

    this.totalUsd += inputCost + outputCost + cacheWriteCost + cacheReadCost;
  }

  assertWithinBudget(): void {
    if (this.totalUsd > this.capUsd) {
      throw new BrandCaptureBudgetExceeded(this.totalUsd, this.capUsd);
    }
  }
}
