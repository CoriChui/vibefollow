-- M1 of the chat-first onboarding feature. Adds the per-founder layout
-- preference that drives whether the dashboard renders the new
-- chat-first surface (inline chat + icon-only left rail + hero voice
-- card) or the original labeled-sidebar layout.
--
-- New founders default to TRUE so they get the new experience without
-- having to opt in. Existing founders also get TRUE on this migration —
-- the rollout cohort gate is enforced at the application layer in week
-- 4, not at the database default, so we keep schema and rollout
-- decisions in separate domains.

ALTER TABLE "users"
  ADD COLUMN "chat_first_ui_mode" BOOLEAN NOT NULL DEFAULT true;
