-- Migration: add_trigger_rule_audience_indexes
-- Additive only — no NOT NULL on existing rows, no backfill required.

-- TrackedUser composite indexes for DSL compiler
CREATE INDEX IF NOT EXISTS "tracked_users_project_id_lifecycle_stage_idx"
  ON "tracked_users" ("project_id", "lifecycle_stage");

CREATE INDEX IF NOT EXISTS "tracked_users_project_id_plan_interval_idx"
  ON "tracked_users" ("project_id", "plan_interval");

CREATE INDEX IF NOT EXISTS "tracked_users_project_id_plan_mrr_idx"
  ON "tracked_users" ("project_id", "plan_mrr");

-- TriggerRuleConfig cache columns (nullable — purely additive)
ALTER TABLE "trigger_rule_configs" ADD COLUMN IF NOT EXISTS "audience_size" INTEGER;
ALTER TABLE "trigger_rule_configs" ADD COLUMN IF NOT EXISTS "last_dry_run_at" TIMESTAMP WITH TIME ZONE;
ALTER TABLE "trigger_rule_configs" ADD COLUMN IF NOT EXISTS "last_dry_run_count" INTEGER;
