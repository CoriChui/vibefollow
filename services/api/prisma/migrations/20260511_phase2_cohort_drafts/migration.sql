-- Phase-2.1 cohort architecture (see docs/cohort-based-draft-generation.md §3.6).
-- CohortDraft = AI-generated body shared across users in the same structural
-- cohort. Per-recipient Draft rows reference back via cohort_draft_id.

CREATE TABLE "cohort_drafts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "trigger_rule" "trigger_rule" NOT NULL,
  "signature" TEXT NOT NULL,
  "schema_version" TEXT NOT NULL DEFAULT 'v2',
  "subject_template" TEXT NOT NULL,
  "body_html_template" TEXT NOT NULL,
  "body_text_template" TEXT NOT NULL,
  "cta_text" TEXT NOT NULL,
  "cta_url" TEXT NOT NULL,
  "reasoning" TEXT NOT NULL,
  "confidence" DOUBLE PRECISION NOT NULL,
  "prompt" JSONB NOT NULL,
  "retrieved_chunks" JSONB NOT NULL,
  "llm_input_tokens" INTEGER NOT NULL DEFAULT 0,
  "llm_cached_input_tokens" INTEGER NOT NULL DEFAULT 0,
  "llm_cache_creation_tokens" INTEGER NOT NULL DEFAULT 0,
  "llm_output_tokens" INTEGER NOT NULL DEFAULT 0,
  "llm_cost_micro_usd" INTEGER NOT NULL DEFAULT 0,
  "llm_model" TEXT NOT NULL,
  "generated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "expires_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "cohort_drafts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "cohort_drafts_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX "cohort_drafts_proj_rule_sig_unique"
  ON "cohort_drafts" ("project_id", "trigger_rule", "signature");
CREATE INDEX "cohort_drafts_proj_rule_sig_expires_idx"
  ON "cohort_drafts" ("project_id", "trigger_rule", "signature", "expires_at");

ALTER TABLE "drafts"
  ADD COLUMN "cohort_draft_id" UUID,
  ADD COLUMN "generation_strategy" TEXT NOT NULL DEFAULT 'per_user_sonnet',
  ADD CONSTRAINT "drafts_cohort_draft_id_fkey"
    FOREIGN KEY ("cohort_draft_id") REFERENCES "cohort_drafts"("id") ON DELETE SET NULL;

CREATE INDEX "drafts_cohort_draft_id_idx" ON "drafts" ("cohort_draft_id");

ALTER TABLE "settings"
  ADD COLUMN "draft_generation_strategy" TEXT NOT NULL DEFAULT 'per_user_sonnet';
