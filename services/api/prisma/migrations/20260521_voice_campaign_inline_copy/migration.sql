-- M3.4.5 of chat-first onboarding. Adds the inline copy columns on
-- SequenceStep that the voice-campaigns fire endpoint writes, and the
-- voice_metadata audit column on Sequence that captures the parser's
-- input + reasoning + confidence for REQ-101-style auditing.
--
-- All four columns are NULLable so existing template-driven sequences
-- and steps are unchanged. The evaluator (m3.4.6) reads them as
-- "render this raw copy when templateId IS NULL".

ALTER TABLE "sequence_steps"
  ADD COLUMN "subject"   TEXT NULL,
  ADD COLUMN "body_text" TEXT NULL,
  ADD COLUMN "body_html" TEXT NULL;

ALTER TABLE "sequences"
  ADD COLUMN "voice_metadata" JSONB NULL;
