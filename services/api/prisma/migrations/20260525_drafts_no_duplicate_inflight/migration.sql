-- DB-level guard against duplicate in-flight drafts for the same
-- (project, tracked_user, trigger_rule). Before this index, dedup relied
-- on an in-memory Set inside TriggerEvaluator plus BullMQ concurrency=1,
-- which doesn't bind across replicas. Multi-replica deploys or a crashed
-- mid-tick could produce duplicates.
--
-- The index is PARTIAL — only non-terminal statuses count. Once a draft is
-- auto_sent / skipped / expired, a new draft for the same (user, rule) is
-- a legitimate re-engagement attempt.
--
-- Pre-flight cleanup (added 2026-05-25 after the first deploy attempt of
-- this migration failed with 23505 — production already had pre-existing
-- duplicate in-flight drafts that the index can't tolerate):
--
--   For every (project, user, rule) triplet with more than one non-terminal
--   draft, keep the oldest row (FIFO — the founder has had it visible the
--   longest) and mark the newer duplicates as skipped. This preserves the
--   audit trail (no DELETE), settles the partial unique constraint, and
--   doesn't ship stale duplicate emails.
--
-- Index name kept short for `\d drafts` legibility.

BEGIN;

WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY project_id, tracked_user_id, trigger_rule
      ORDER BY created_at ASC, id ASC
    ) AS rn
  FROM drafts
  WHERE status IN ('pending', 'approved', 'edited', 'postponed', 'escalated')
)
UPDATE drafts
SET
  status     = 'skipped',
  skipped_at = NOW(),
  updated_at = NOW()
WHERE id IN (SELECT id FROM ranked WHERE rn > 1);

CREATE UNIQUE INDEX "drafts_inflight_uniq"
  ON "drafts" ("project_id", "tracked_user_id", "trigger_rule")
  WHERE "status" IN ('pending', 'approved', 'edited', 'postponed', 'escalated');

COMMIT;
