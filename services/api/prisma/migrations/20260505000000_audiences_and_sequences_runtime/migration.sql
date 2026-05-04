-- Migration: audiences_and_sequences_runtime (feature 11, task 1)
-- Purely additive. Extends SequenceEnrollment with projectId (backfilled from
-- sequences.project_id), adds a partial unique index enforcing one active
-- enrollment per user per project at DB level, and adds a composite cron index
-- on audiences for the 15-min recount processor.

-- -----------------------------------------------------------------------------
-- 1. Add nullable project_id column to sequence_enrollments
-- -----------------------------------------------------------------------------

ALTER TABLE "sequence_enrollments" ADD COLUMN "project_id" UUID;

-- -----------------------------------------------------------------------------
-- 2. Backfill project_id from sequences.project_id within the same transaction
-- -----------------------------------------------------------------------------

UPDATE "sequence_enrollments" se
SET "project_id" = s."project_id"
FROM "sequences" s
WHERE se."sequence_id" = s."id";

-- -----------------------------------------------------------------------------
-- 3. Set NOT NULL after backfill (safe: all rows are now populated)
-- -----------------------------------------------------------------------------

ALTER TABLE "sequence_enrollments" ALTER COLUMN "project_id" SET NOT NULL;

-- -----------------------------------------------------------------------------
-- 4. Add FK: sequence_enrollments.project_id → projects.id (CASCADE)
-- -----------------------------------------------------------------------------

ALTER TABLE "sequence_enrollments"
  ADD CONSTRAINT "sequence_enrollments_project_id_fkey"
  FOREIGN KEY ("project_id") REFERENCES "projects"("id")
  ON UPDATE CASCADE ON DELETE CASCADE;

-- -----------------------------------------------------------------------------
-- 5. Composite index for sweeper: per-project active enrollment queries
-- -----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS "sequence_enrollments_project_id_exited_at_idx"
  ON "sequence_enrollments" ("project_id", "exited_at");

-- -----------------------------------------------------------------------------
-- 6. Partial unique: one active enrollment per user per project
--    (BR-11-01: user in Sequence A cannot auto-enroll Sequence B)
--    Enforced at DB level; app layer catches P2002 → already_enrolled error.
-- -----------------------------------------------------------------------------

CREATE UNIQUE INDEX IF NOT EXISTS "one_active_enrollment_per_user_per_project"
  ON "sequence_enrollments" ("project_id", "tracked_user_id")
  WHERE "exited_at" IS NULL;

-- -----------------------------------------------------------------------------
-- 7. Audience cron composite index for 15-min recount processor
--    Allows efficient SELECT WHERE cachedAt < now()-15min ORDER BY cachedAt NULLS FIRST
-- -----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS "audiences_project_id_cached_at_idx"
  ON "audiences" ("project_id", "cached_at");
