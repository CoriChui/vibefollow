-- Project.assistant_name — display name for the AI revenue manager.
--
-- Surfaces in the chat dock placeholder, LLM system prompt persona, and
-- email signature. Default 'Reese' chosen 2026-05-28 (gender-neutral,
-- two-syllable, reads as a real coworker name in English).
--
-- NOT NULL with a default so every existing row picks up 'Reese' on
-- migrate — no backfill step needed and no nullable handling on the
-- read path. Founders can rename via Settings → Sending.
--
-- CHECK constraint enforces the same character class as the DTO
-- (letters / digits / spaces / hyphens, 1-32 chars). DB-level guard so
-- a controller path that forgot the validator can't still corrupt the
-- value.

ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "assistant_name" TEXT NOT NULL DEFAULT 'Reese';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'projects_assistant_name_format_check'
  ) THEN
    ALTER TABLE "projects"
      ADD CONSTRAINT "projects_assistant_name_format_check"
      CHECK (
        length("assistant_name") BETWEEN 1 AND 32
        AND "assistant_name" ~ '^[A-Za-z0-9][A-Za-z0-9 \-]{0,31}$'
      );
  END IF;
END $$;
