-- TrackedUser.stage_entered_at — wall-clock of the most-recent lifecycle
-- stage transition for the user.
--
-- Background: the re-engagement (at_risk_winback) and win-back
-- (churned_reactivation) rules need "user has been in stage X for ≥ N
-- days" to gate retention emails. Pre-2026-05-27 they used
-- `updated_at` as a proxy — but updated_at is touched by every row
-- write (engagement-score recompute on event ingest, lastEventAt
-- refresh, trait writes), so an at_risk user whose ingest is still
-- firing has updated_at perpetually within the cutoff window and is
-- never eligible for re-engagement. Audit confirmed this was broken
-- in production.
--
-- Backfill strategy: set stage_entered_at = updated_at for existing
-- rows. This is best-effort — for users whose updated_at has been
-- refreshed since their last stage transition, the resulting timestamp
-- is too recent (the rule will under-fire slightly during a transition
-- window), but it will never over-fire (the rule uses ≤ cutoff so an
-- artificially recent value just delays eligibility). Future stage
-- transitions write the real value.

ALTER TABLE "tracked_users"
  ADD COLUMN "stage_entered_at" TIMESTAMPTZ;

UPDATE "tracked_users"
  SET "stage_entered_at" = "updated_at"
  WHERE "stage_entered_at" IS NULL;

-- Index supporting the re-engagement / win-back queries:
--   WHERE project_id = ? AND lifecycle_stage = ? AND stage_entered_at <= ?
CREATE INDEX "tracked_users_project_stage_entered_idx"
  ON "tracked_users" ("project_id", "lifecycle_stage", "stage_entered_at");
