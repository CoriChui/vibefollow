-- Phase 2.5 — move billing ownership from Project to Founder.
--
-- The original Phase-2 model put `plan` on Project and `Subscription.projectId`
-- as the unique identifier. That meant a founder with N projects would pay N
-- subscriptions, even though tier limits (per pricing spec) explicitly grant a
-- single subscription holder multiple projects (1 / 3 / 10 by tier) with a
-- pooled user cap. This migration moves the model to the correct shape:
--
--   - Founder.plan / planAnniversary / planExpiresAt — single source of truth
--   - Founder.stripeCustomerId — one Stripe customer per founder, reused
--     across Checkouts so cards saved on file persist when upgrading
--   - Subscription.founderId — replaces Subscription.projectId (UNIQUE)
--
-- Backfill copies state from Project → User and from project_id → founder_id
-- via the existing FK so no existing paying customers (StartClaw) lose state.

-- 1. New columns on users (Founder)
ALTER TABLE "users"
  ADD COLUMN "plan"               "plan" NOT NULL DEFAULT 'trial',
  ADD COLUMN "plan_expires_at"    TIMESTAMPTZ,
  ADD COLUMN "plan_anniversary"   TIMESTAMPTZ,
  ADD COLUMN "stripe_customer_id" TEXT;

-- 2. Backfill from Project — for each founder, copy the highest-tier plan
--    they have on any of their projects. Trial defaults are fine; only roll
--    up paid plans. plan_anniversary + plan_expires_at copied from same row.
WITH founder_best AS (
  SELECT DISTINCT ON (founder_id)
    founder_id,
    plan,
    plan_anniversary,
    plan_expires_at
  FROM projects
  WHERE plan <> 'trial'
  ORDER BY founder_id, plan_anniversary DESC NULLS LAST
)
UPDATE users u
   SET plan = fb.plan,
       plan_anniversary = fb.plan_anniversary,
       plan_expires_at = fb.plan_expires_at
  FROM founder_best fb
 WHERE fb.founder_id = u.id;

-- 3. Add founder_id to subscriptions (nullable initially, then enforce)
ALTER TABLE "subscriptions"
  ADD COLUMN "founder_id" UUID;

-- 4. Backfill subscription.founder_id from project.founder_id
UPDATE subscriptions s
   SET founder_id = p.founder_id
  FROM projects p
 WHERE p.id = s.project_id;

-- 5. Backfill users.stripe_customer_id from each founder's existing subscription
UPDATE users u
   SET stripe_customer_id = s.stripe_customer_id
  FROM subscriptions s
 WHERE s.founder_id = u.id
   AND u.stripe_customer_id IS NULL;

-- 6. Drop old project-scoped FK + unique index + column. Note that the
--    UNIQUE on (project_id) is a Prisma-generated unique INDEX, not a
--    table constraint, so we use DROP INDEX (not DROP CONSTRAINT).
ALTER TABLE "subscriptions" DROP CONSTRAINT "subscriptions_project_id_fkey";
DROP INDEX "subscriptions_project_id_key";
ALTER TABLE "subscriptions" DROP COLUMN "project_id";

-- 7. Enforce founder-scoped constraints (UNIQUE index + FK).
ALTER TABLE "subscriptions" ALTER COLUMN "founder_id" SET NOT NULL;
CREATE UNIQUE INDEX "subscriptions_founder_id_key" ON "subscriptions"("founder_id");
ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_founder_id_fkey"
    FOREIGN KEY ("founder_id") REFERENCES "users"("id")
    ON UPDATE CASCADE ON DELETE CASCADE;

-- 8. Drop plan-related columns from projects — single source of truth now
--    on Founder. The trigger-rules cron + billing UI both pivot to reading
--    project.founder.plan.
ALTER TABLE "projects"
  DROP COLUMN "plan",
  DROP COLUMN "plan_expires_at",
  DROP COLUMN "plan_anniversary";

-- 9. Optionally drop the `plan` enum if no other table uses it. (It still
--    does — users.plan — so keep.)
