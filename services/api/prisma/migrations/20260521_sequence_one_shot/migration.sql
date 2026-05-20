-- M3 of the chat-first onboarding feature. Adds the one_shot flag
-- that distinguishes voice-driven ad-hoc campaigns (fire once, then
-- archive themselves) from the founder's evergreen recurring
-- sequences. Default Sequences list filters these out via the
-- partial index below so a busy "Past campaigns" archive doesn't
-- clutter the operational view.

ALTER TABLE "sequences"
  ADD COLUMN "one_shot" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "sequences_active_one_shot_idx"
  ON "sequences" ("project_id", "status")
  WHERE "one_shot" = false;
