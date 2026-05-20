-- Tracks when a subscription first entered past_due so the auto-downgrade
-- cron can drop founders to trial 7 days later. Cleared on payment success.

ALTER TABLE "subscriptions"
  ADD COLUMN "past_due_since" TIMESTAMPTZ;

-- Backfill: any subscription currently in past_due gets `now()` so the
-- 7-day clock starts from this deploy rather than retroactively expiring.
UPDATE "subscriptions"
  SET "past_due_since" = NOW()
  WHERE "status" = 'past_due' AND "past_due_since" IS NULL;
