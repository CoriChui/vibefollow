-- Billing Phase 1 (manual billing + metering widget).
--
-- Adds:
--   1. monthly_usages.active_nurtured_users — the new billable unit.
--      Counts TrackedUsers in non-terminal lifecycle stages who received
--      ≥1 sent draft in the calendar month. Populated by
--      MonthlyUsageService.recomputeForProject.
--
--   2. plan enum + projects.plan / plan_expires_at / plan_anniversary —
--      the tier each project is currently on. `trial` is the default for
--      new projects (14-day no-CC trial). `plan_expires_at` only set for
--      trial; ignored for paid plans. `plan_anniversary` is the day-of-
--      cycle anchor — set when the project moves off trial to paid.

-- 1. New billable counter on monthly_usages
ALTER TABLE "monthly_usages"
  ADD COLUMN "active_nurtured_users" INTEGER NOT NULL DEFAULT 0;

-- 2. plan enum + projects fields
CREATE TYPE "plan" AS ENUM ('trial', 'startup', 'growing', 'scale', 'enterprise');

ALTER TABLE "projects"
  ADD COLUMN "plan" "plan" NOT NULL DEFAULT 'trial',
  ADD COLUMN "plan_expires_at" TIMESTAMPTZ,
  ADD COLUMN "plan_anniversary" TIMESTAMPTZ;

-- Backfill: any existing project with a paying customer is set to 'startup'.
-- For the dev/test seed projects we keep the default 'trial'. Production
-- backfill is handled in Phase 1.8 via a one-shot UPDATE per project.
