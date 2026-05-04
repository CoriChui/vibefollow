-- CreateEnum
CREATE TYPE "agent_action_status" AS ENUM ('pending', 'confirmed', 'executed', 'failed', 'rolled_back');

-- CreateEnum
CREATE TYPE "chat_role" AS ENUM ('user', 'assistant', 'tool_call', 'tool_result', 'system');

-- CreateEnum
CREATE TYPE "chat_model_tier" AS ENUM ('haiku', 'sonnet', 'opus');

-- CreateEnum
CREATE TYPE "chat_surface" AS ENUM ('in_app_chat', 'mcp_stdio');

-- CreateEnum
CREATE TYPE "template_status" AS ENUM ('draft', 'active', 'archived');

-- CreateEnum
CREATE TYPE "sequence_status" AS ENUM ('draft', 'active', 'paused', 'archived');

-- CreateEnum
CREATE TYPE "trigger_rule_kind" AS ENUM ('welcome', 'onboarding_stall', 'activation_nudge', 'feature_highlight', 'trial_expiring', 'at_risk_winback', 'upsell_ready', 'churned_reactivation', 'custom_segment');

-- AlterEnum
ALTER TYPE "draft_status" ADD VALUE 'pending_reply';

-- AlterTable
ALTER TABLE "drafts" ADD COLUMN     "sequence_enrollment_id" UUID,
ADD COLUMN     "sequence_step_id" UUID,
ADD COLUMN     "template_id" UUID,
ADD COLUMN     "template_slots" JSONB;

-- CreateTable
CREATE TABLE "brand_profiles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "palette" JSONB NOT NULL,
    "typography" JSONB NOT NULL,
    "voice_tokens" JSONB NOT NULL,
    "raw_snapshot" JSONB,
    "captured_from_url" TEXT,
    "captured_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "brand_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "templates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "status" "template_status" NOT NULL DEFAULT 'draft',
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "brand_profile_id" UUID,
    "brand_snapshot" JSONB NOT NULL,
    "slot_defaults" JSONB NOT NULL,
    "mjml_skeleton" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "template_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "template_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audiences" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "predicate_json" JSONB NOT NULL,
    "cached_count" INTEGER,
    "cached_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "audiences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trigger_rule_configs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "kind" "trigger_rule_kind" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL,
    "predicate_json" JSONB NOT NULL DEFAULT '{}',
    "template_id" UUID,
    "audience_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "trigger_rule_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "founder_id" UUID NOT NULL,
    "project_id" UUID,
    "surface" "chat_surface" NOT NULL DEFAULT 'in_app_chat',
    "title" TEXT,
    "summary_so_far" TEXT,
    "summary_up_to_msg_id" TEXT,
    "total_input_tokens" INTEGER NOT NULL DEFAULT 0,
    "total_output_tokens" INTEGER NOT NULL DEFAULT 0,
    "total_cache_read_tokens" INTEGER NOT NULL DEFAULT 0,
    "total_cache_write_tokens" INTEGER NOT NULL DEFAULT 0,
    "total_cost_micro_usd" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "last_active_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "session_id" UUID NOT NULL,
    "role" "chat_role" NOT NULL,
    "content" JSONB NOT NULL,
    "page_context" JSONB,
    "model_tier" "chat_model_tier",
    "tool_use_id" TEXT,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "cache_read_tokens" INTEGER,
    "cache_write_tokens" INTEGER,
    "cost_micro_usd" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_budgets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "founder_id" UUID NOT NULL,
    "monthly_cap_micro_usd" BIGINT NOT NULL DEFAULT 50000,
    "spent_micro_usd" BIGINT NOT NULL DEFAULT 0,
    "year_month" TEXT NOT NULL,
    "messages_today" INTEGER NOT NULL DEFAULT 0,
    "messages_day_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "chat_budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_actions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "founder_id" UUID NOT NULL,
    "project_id" UUID,
    "session_id" UUID,
    "message_id" UUID,
    "surface" "chat_surface" NOT NULL,
    "api_key_id" UUID,
    "ip_address" TEXT,
    "tool_name" TEXT NOT NULL,
    "tool_use_id" TEXT,
    "status" "agent_action_status" NOT NULL DEFAULT 'pending',
    "requires_approval" BOOLEAN NOT NULL DEFAULT false,
    "idempotency_key" TEXT,
    "args_json" JSONB NOT NULL,
    "before_state" JSONB,
    "after_state" JSONB,
    "error_message" TEXT,
    "cost_micro_usd" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sequences" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "status" "sequence_status" NOT NULL DEFAULT 'draft',
    "audience_id" UUID,
    "trigger_rule_config_id" UUID,
    "exit_on_reply" BOOLEAN NOT NULL DEFAULT true,
    "goal_key_action_id" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "sequences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sequence_steps" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sequence_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "variant_key" TEXT NOT NULL DEFAULT 'A',
    "template_id" UUID,
    "delay_hours" INTEGER NOT NULL,
    "exit_condition" JSONB,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "sequence_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sequence_enrollments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sequence_id" UUID NOT NULL,
    "tracked_user_id" UUID NOT NULL,
    "current_step" INTEGER NOT NULL DEFAULT 0,
    "next_send_at" TIMESTAMPTZ,
    "enrolled_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "exited_at" TIMESTAMPTZ,
    "exit_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "sequence_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "brand_profiles_project_id_key" ON "brand_profiles"("project_id");

-- CreateIndex
CREATE INDEX "templates_project_id_status_idx" ON "templates"("project_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "template_versions_template_id_version_key" ON "template_versions"("template_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "audiences_project_id_name_key" ON "audiences"("project_id", "name");

-- CreateIndex
CREATE INDEX "chat_sessions_founder_id_last_active_at_idx" ON "chat_sessions"("founder_id", "last_active_at" DESC);

-- CreateIndex
CREATE INDEX "chat_messages_session_id_created_at_idx" ON "chat_messages"("session_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "chat_budgets_founder_id_key" ON "chat_budgets"("founder_id");

-- CreateIndex
CREATE INDEX "agent_actions_project_id_created_at_idx" ON "agent_actions"("project_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "agent_actions_founder_id_created_at_idx" ON "agent_actions"("founder_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "agent_actions_status_requires_approval_idx" ON "agent_actions"("status", "requires_approval");

-- CreateIndex
CREATE UNIQUE INDEX "sequences_project_id_name_key" ON "sequences"("project_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "sequence_steps_sequence_id_position_variant_key_key" ON "sequence_steps"("sequence_id", "position", "variant_key");

-- CreateIndex
CREATE INDEX "sequence_enrollments_next_send_at_exited_at_idx" ON "sequence_enrollments"("next_send_at", "exited_at");

-- CreateIndex
CREATE UNIQUE INDEX "sequence_enrollments_sequence_id_tracked_user_id_key" ON "sequence_enrollments"("sequence_id", "tracked_user_id");

-- AddForeignKey
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_sequence_enrollment_id_fkey" FOREIGN KEY ("sequence_enrollment_id") REFERENCES "sequence_enrollments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_sequence_step_id_fkey" FOREIGN KEY ("sequence_step_id") REFERENCES "sequence_steps"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brand_profiles" ADD CONSTRAINT "brand_profiles_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "templates" ADD CONSTRAINT "templates_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "templates" ADD CONSTRAINT "templates_brand_profile_id_fkey" FOREIGN KEY ("brand_profile_id") REFERENCES "brand_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_versions" ADD CONSTRAINT "template_versions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_versions" ADD CONSTRAINT "template_versions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audiences" ADD CONSTRAINT "audiences_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trigger_rule_configs" ADD CONSTRAINT "trigger_rule_configs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trigger_rule_configs" ADD CONSTRAINT "trigger_rule_configs_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trigger_rule_configs" ADD CONSTRAINT "trigger_rule_configs_audience_id_fkey" FOREIGN KEY ("audience_id") REFERENCES "audiences"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_sessions" ADD CONSTRAINT "chat_sessions_founder_id_fkey" FOREIGN KEY ("founder_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_sessions" ADD CONSTRAINT "chat_sessions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "chat_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_budgets" ADD CONSTRAINT "chat_budgets_founder_id_fkey" FOREIGN KEY ("founder_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_founder_id_fkey" FOREIGN KEY ("founder_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "chat_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "chat_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "api_keys"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_audience_id_fkey" FOREIGN KEY ("audience_id") REFERENCES "audiences"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_trigger_rule_config_id_fkey" FOREIGN KEY ("trigger_rule_config_id") REFERENCES "trigger_rule_configs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sequence_steps" ADD CONSTRAINT "sequence_steps_sequence_id_fkey" FOREIGN KEY ("sequence_id") REFERENCES "sequences"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sequence_steps" ADD CONSTRAINT "sequence_steps_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sequence_enrollments" ADD CONSTRAINT "sequence_enrollments_sequence_id_fkey" FOREIGN KEY ("sequence_id") REFERENCES "sequences"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sequence_enrollments" ADD CONSTRAINT "sequence_enrollments_tracked_user_id_fkey" FOREIGN KEY ("tracked_user_id") REFERENCES "tracked_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Partial unique indexes (not expressible in Prisma SDL — maintained manually across migrations)
CREATE UNIQUE INDEX one_default_per_project ON templates (project_id) WHERE is_default = true;
CREATE UNIQUE INDEX trigger_rule_kind_unique_per_project ON trigger_rule_configs (project_id, kind) WHERE kind <> 'custom_segment';
CREATE UNIQUE INDEX agent_actions_idempotency_per_founder ON agent_actions (founder_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- ============================================================================
-- SEED: backfill BrandProfile, default Template, and 8 TriggerRuleConfig rows
-- per existing project. Guarded by WHERE NOT EXISTS so re-runs are idempotent.
-- Justification: see workspace/decisions/control-plane-schema.md and
-- workspace/releases/2026-05-03-agentic-control-plane/features/
-- 01-control-plane-schema/feature.yaml intent_qa Q2.
-- ============================================================================

-- 1. One brand_profiles row per project
INSERT INTO brand_profiles (
  id, project_id, palette, typography, voice_tokens,
  raw_snapshot, captured_from_url, captured_at, created_at, updated_at
)
SELECT
  gen_random_uuid(),
  p.id,
  '{"accent":"#3B82F6","background":"#FFFFFF","text":"#111827"}'::jsonb,
  '{"family":"system-ui, sans-serif","baseSize":"16px"}'::jsonb,
  '{"tone":"professional","samples":[]}'::jsonb,
  NULL, NULL, NULL,
  NOW(), NOW()
FROM projects p
WHERE NOT EXISTS (
  SELECT 1 FROM brand_profiles bp WHERE bp.project_id = p.id
);

-- 2. One default 'active' Template per project, linked to the brand_profile
INSERT INTO templates (
  id, project_id, name, status, is_default, brand_profile_id,
  brand_snapshot, slot_defaults, mjml_skeleton, created_at, updated_at
)
SELECT
  gen_random_uuid(),
  p.id,
  'Default plain',
  'active',
  true,
  (SELECT id FROM brand_profiles WHERE project_id = p.id),
  '{}'::jsonb,
  '{"subject":"","body":""}'::jsonb,
  '<mjml><mj-body><mj-section><mj-column><mj-text>{{body}}</mj-text></mj-column></mj-section></mj-body></mjml>',
  NOW(), NOW()
FROM projects p
WHERE NOT EXISTS (
  SELECT 1 FROM templates t WHERE t.project_id = p.id AND t.is_default = true
);

-- 3. Eight standard trigger_rule_configs per project (priority order
--    matches services/api/src/modules/ai-engine/trigger-engine/rules/index.ts).
--    predicate_json intentionally empty — feature 09 wires the compiler.
INSERT INTO trigger_rule_configs (
  id, project_id, kind, enabled, priority,
  predicate_json, template_id, audience_id, created_at, updated_at
)
SELECT
  gen_random_uuid(),
  p.id,
  rules.kind::trigger_rule_kind,
  true,
  rules.priority,
  '{}'::jsonb,
  NULL, NULL,
  NOW(), NOW()
FROM projects p
CROSS JOIN (VALUES
  ('welcome', 1),
  ('onboarding_stall', 2),
  ('activation_nudge', 3),
  ('feature_highlight', 4),
  ('trial_expiring', 5),
  ('at_risk_winback', 6),
  ('upsell_ready', 7),
  ('churned_reactivation', 8)
) AS rules(kind, priority)
WHERE NOT EXISTS (
  SELECT 1 FROM trigger_rule_configs trc
  WHERE trc.project_id = p.id AND trc.kind = rules.kind::trigger_rule_kind
);
