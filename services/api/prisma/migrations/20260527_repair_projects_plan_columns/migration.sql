-- Repair migration: re-add `projects.plan`, `plan_expires_at`, `plan_anniversary`.
--
-- Background: migration 20260519_billing_phase_1_metering_and_plan was
-- recorded as applied (finished_at non-null, rolled_back_at NULL,
-- applied_steps_count=1) in _prisma_migrations on the production DB.
-- However a direct inspection of `\d projects` shows the three columns
-- are MISSING — they were dropped out-of-band sometime between
-- migration apply and 2026-05-27. The `plan` ENUM type and the sibling
-- `monthly_usages.active_nurtured_users` column from the same
-- migration are still present, so only the projects-side block was
-- reverted.
--
-- We can't reset _prisma_migrations cleanly without risking other rows;
-- the safe path is a forward repair migration that adds the columns
-- back using IF NOT EXISTS guards so it's idempotent in environments
-- where the original migration is intact.

ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "plan" "plan" NOT NULL DEFAULT 'trial',
  ADD COLUMN IF NOT EXISTS "plan_expires_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "plan_anniversary" TIMESTAMPTZ;
