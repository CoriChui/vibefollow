/**
 * CostTracker — pure class, no I/O.
 *
 * Computes cost in micro-USD (integer, round to nearest) for a single
 * Anthropic Messages API call using Haiku 4.5 published pricing.
 *
 * Haiku 4.5 rates (as of 2026, per Anthropic published pricing):
 *   Input:        $0.25  / MTok  → 0.00025  USD/Ktok → 0.00000025  USD/tok
 *   Output:       $1.25  / MTok  → 0.00125  USD/Ktok → 0.00000125  USD/tok
 *   Cache read:   $0.025 / MTok  → 0.000025 USD/Ktok → 0.000000025 USD/tok
 *   Cache write:  $0.30  / MTok  → 0.0003   USD/Ktok → 0.0000003   USD/tok
 *
 * micro-USD = USD * 1_000_000
 */

/** Rates in micro-USD per token. */
const HAIKU_4_5_RATES = {
  inputPerToken: 0.25, // USD/MTok → multiply by 1e6 then divide by 1e6 = 0.25 micro-USD/tok
  outputPerToken: 1.25, // USD/MTok
  cacheReadPerToken: 0.025, // USD/MTok
  cacheWritePerToken: 0.3, // USD/MTok
} as const;

export interface CostComputeInput {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Must be the Haiku 4.5 model id. Validated at call time. */
  model: string;
}

export class CostTracker {
  /**
   * Computes cost in micro-USD (integer, rounded to nearest).
   *
   * Formula: each token type × (rate USD/MTok) / 1_000_000 tokens × 1_000_000 micro-USD/USD
   *          = tokens × rate (since the two 1e6 factors cancel)
   *
   * So: cost_micro_usd = (inputTokens * 0.25 + outputTokens * 1.25 + cacheReadTokens * 0.025 + cacheWriteTokens * 0.30)
   */
  compute(input: CostComputeInput): number {
    const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = input;

    const microUsd =
      inputTokens * HAIKU_4_5_RATES.inputPerToken +
      outputTokens * HAIKU_4_5_RATES.outputPerToken +
      cacheReadTokens * HAIKU_4_5_RATES.cacheReadPerToken +
      cacheWriteTokens * HAIKU_4_5_RATES.cacheWritePerToken;

    return Math.round(microUsd);
  }
}
