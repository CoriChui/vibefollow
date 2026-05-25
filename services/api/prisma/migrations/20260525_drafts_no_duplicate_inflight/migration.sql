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
-- Index name kept short for `\d drafts` legibility.

CREATE UNIQUE INDEX "drafts_inflight_uniq"
  ON "drafts" ("project_id", "tracked_user_id", "trigger_rule")
  WHERE "status" IN ('pending', 'approved', 'edited', 'postponed', 'escalated');
