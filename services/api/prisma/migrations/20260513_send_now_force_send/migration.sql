-- "Send now" quiet-hours bypass.
--
-- The cluster-level (and future per-draft) "Send now" action signals an
-- explicit founder commitment to immediate send. The deadline-cron's
-- quiet-hours combiner would otherwise re-defer drafts whose recipients
-- are in their local 22:00-08:00 window, making the button feel broken.
--
-- This column is set TRUE by cohort_actions.sendCohortNow on each mutable
-- child draft; the deadline-cron then skips the quiet-hours check when it
-- is true. Throttle + DKIM gate still apply.
ALTER TABLE "drafts"
  ADD COLUMN "force_send" BOOLEAN NOT NULL DEFAULT FALSE;
