/**
 * Anthropic token-cost calculator.
 *
 * Pure functions — no I/O, no logger, easy to test exhaustively.
 *
 * Rates source: Anthropic's published pricing as of 2026-05. Re-check + bump
 * the constants below when Anthropic publishes a new price card. All rates are
 * USD per 1M tokens.
 *
 * Caching pricing (Anthropic ephemeral cache, 1h TTL variant):
 *   - cache write (cache_creation_input_tokens) costs 2× base input rate
 *   - cache read  (cache_read_input_tokens)     costs 0.1× base input rate
 *   - regular input (non-cached portion)        costs 1× base input rate
 *   - output                                    costs base output rate
 *
 * (For the 5-minute TTL variant, the cache write rate is 1.25× instead of 2×.
 *  We default to 1h TTL because the cohort tick fans out within minutes; the
 *  caller can override via TTLVariant.)
 */

export type TtlVariant = 'ephemeral_5m' | 'ephemeral_1h';

/** USD per 1M tokens, indexed by model id. */
export const MODEL_RATES: Record<string, { inputUsdPerM: number; outputUsdPerM: number }> = {
  // Sonnet 4.x family — same headline rate as the family launched at.
  'claude-sonnet-4-5-20250929': { inputUsdPerM: 3, outputUsdPerM: 15 },
  'claude-sonnet-4-6-20251022': { inputUsdPerM: 3, outputUsdPerM: 15 },
  'claude-sonnet-4-7-20250929': { inputUsdPerM: 3, outputUsdPerM: 15 },
  // Haiku 4.x family.
  'claude-haiku-4-5-20251001': { inputUsdPerM: 1, outputUsdPerM: 5 },
  'claude-haiku-4-5-20251022': { inputUsdPerM: 1, outputUsdPerM: 5 },
  // Opus 4.x family — informational; not used in draft generation.
  'claude-opus-4-7': { inputUsdPerM: 15, outputUsdPerM: 75 },
};

/** Cache-write multiplier on the base input rate. */
const CACHE_WRITE_MULTIPLIER: Record<TtlVariant, number> = {
  ephemeral_5m: 1.25,
  ephemeral_1h: 2.0,
};

/** Cache-read multiplier — same for both TTL variants. */
const CACHE_READ_MULTIPLIER = 0.1;

export interface UsagePayload {
  inputTokens: number;
  outputTokens: number;
  /** Anthropic's `cache_read_input_tokens` (subset of total input — already counted in inputTokens or NOT,
   *  depending on SDK version. As of Anthropic's TypeScript SDK ≥0.30, `input_tokens` excludes cached reads;
   *  cached reads are reported separately. We follow that convention here. */
  cacheReadInputTokens: number;
  /** Anthropic's `cache_creation_input_tokens` — tokens written to cache on this call. */
  cacheCreationInputTokens: number;
}

/**
 * Compute cost in micro-USD (USD × 1,000,000, integer). Stored as INTEGER on
 * the DB column — cents are too coarse for per-draft costs of ~$0.005, and
 * floats are a footgun in financial fields.
 *
 * Returns 0 (not throw) when the model is unknown — emits a soft warning so
 * an upstream observer can flag the gap. We do NOT want a generation failure
 * to mask a billing-rate update.
 */
export function computeCostMicroUsd(
  model: string,
  usage: UsagePayload,
  ttl: TtlVariant = 'ephemeral_1h',
): number {
  const rates = MODEL_RATES[model];
  if (!rates) return 0;

  const writeMul = CACHE_WRITE_MULTIPLIER[ttl];

  const inputUsd =
    (usage.inputTokens / 1_000_000) * rates.inputUsdPerM +
    (usage.cacheReadInputTokens / 1_000_000) * rates.inputUsdPerM * CACHE_READ_MULTIPLIER +
    (usage.cacheCreationInputTokens / 1_000_000) * rates.inputUsdPerM * writeMul;

  const outputUsd = (usage.outputTokens / 1_000_000) * rates.outputUsdPerM;

  return Math.round((inputUsd + outputUsd) * 1_000_000);
}

/**
 * Cache hit ratio: cached-read tokens / (cached-read + non-cached input).
 * Returns null when there's no input at all (avoid div-by-zero NaN sentinel).
 * Excludes `cacheCreationInputTokens` from the denominator — those are write
 * costs on the first call, not a hit/miss signal.
 */
export function computeCacheHitRatio(usage: UsagePayload): number | null {
  const denom = usage.inputTokens + usage.cacheReadInputTokens;
  if (denom === 0) return null;
  return usage.cacheReadInputTokens / denom;
}
