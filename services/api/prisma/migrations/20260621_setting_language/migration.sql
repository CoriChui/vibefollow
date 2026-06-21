-- Per-project email language (Phase 2 of the email-language work).
--
-- See docs/superpowers/plans/2026-06-21-email-language-phase2.md.
--
-- A single nullable BCP-47 code column on settings. NULL is the universal
-- default and resolves to `en` in code (resolveLanguage), so every existing
-- English project is unaffected and no backfill is required. The value is
-- written once at onboarding (auto-detected from brand content) and is
-- founder-overridable through the settings UI.
--
-- IF NOT EXISTS so this migration is idempotent against prod schema drift —
-- if a prior partial deploy already added the column, re-running here is a
-- no-op rather than failing the whole transaction.
--
-- Length cap mirrors the DTO-level @Matches validation (a lenient BCP-47
-- code like `en` or `ru-ru` is at most ~12 chars; 16 leaves headroom while
-- preventing arbitrary free text from being persisted if a controller ever
-- forgets the DTO).

ALTER TABLE "settings"
  ADD COLUMN IF NOT EXISTS "language" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'settings_language_len_check'
  ) THEN
    ALTER TABLE "settings"
      ADD CONSTRAINT "settings_language_len_check"
      CHECK ("language" IS NULL OR length("language") <= 16);
  END IF;
END $$;
