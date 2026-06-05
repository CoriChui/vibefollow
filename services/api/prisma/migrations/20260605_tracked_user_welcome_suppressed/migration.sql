-- TrackedUser.welcome_suppressed — welcome-ONLY trigger suppression.
--
-- Background: CSV import with fire_welcome_emails=false used to set
-- `suppress_triggers_until`, which every rule matcher AND the audience
-- DSL treat as "exclude from ALL triggers". That conflated two distinct
-- intents: "don't react to a stale historical replay" (SDK backfill —
-- keeps suppress_triggers_until) versus "don't welcome an existing list,
-- but DO nurture it with lifecycle emails" (CSV import — this column).
--
-- Only `welcome.rule` honours this flag, so an imported contact is
-- eligible for onboarding_stall / trial_urgency / payment_failed / etc.
-- but never receives a welcome. Permanent (no auto-dissolution): an
-- imported list is not a stream of new registrations.
--
-- No dedicated index: the welcome matcher is already anchored by the
-- (project_id, lifecycle_stage) index and this boolean is a low-
-- selectivity residual filter — mirrors manually_disabled /
-- suppress_triggers_until / negatively_replied_at, none of which are
-- indexed on their own.

ALTER TABLE "tracked_users"
  ADD COLUMN "welcome_suppressed" BOOLEAN NOT NULL DEFAULT false;
