-- Server-side onboarding progress (2026-05-26). Replaces the per-device
-- localStorage scratch `arm.onboarding.{projectId}.highestStep` the SPA
-- used to keep. The scratch was the root cause of four founder-visible
-- bugs (cross-tenant leak, rebound onboarding on a fresh browser,
-- stale-pointer "Project not found" after a project deletion,
-- server/client divergence after a manual edit).
--
-- 0 = step 1 not done. 5 = wizard complete.
--
-- Backfill rule: any existing project with at least one Setting row OR
-- at least one Draft row is treated as fully onboarded (step=5). The
-- alternative — leaving everyone at 0 — would re-onboard every live
-- project on the next sign-in, which would itself reproduce the
-- rebound bug we're fixing.

ALTER TABLE "projects"
  ADD COLUMN "onboarding_completed_step" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "homepage_url" TEXT;

-- Backfill: projects with any setting, draft, or first event are
-- treated as complete. Conservative — anything else missed by this
-- heuristic ends up routed through the wizard once, which the founder
-- can dismiss by hitting any step's "Save & continue".
UPDATE "projects" p
SET "onboarding_completed_step" = 5
WHERE
  EXISTS (SELECT 1 FROM "settings" s WHERE s."project_id" = p."id")
  OR EXISTS (SELECT 1 FROM "drafts" d WHERE d."project_id" = p."id")
  OR p."first_event_received_at" IS NOT NULL;
