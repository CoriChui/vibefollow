-- Phase-1 (cohort plan v2): instrument every draft with Anthropic token usage +
-- precomputed cost so we can render the cost meter and measure Lever-1
-- (prompt-caching) hit rate. All columns nullable — existing rows have NULL.
ALTER TABLE "drafts"
  ADD COLUMN "llm_input_tokens" INTEGER,
  ADD COLUMN "llm_cached_input_tokens" INTEGER,
  ADD COLUMN "llm_cache_creation_tokens" INTEGER,
  ADD COLUMN "llm_output_tokens" INTEGER,
  ADD COLUMN "llm_cost_micro_usd" INTEGER,
  ADD COLUMN "llm_model" TEXT;
