-- Free-text voice & tone instructions from the founder.
--
-- Spliced into the draft system prompt under a stable section header
-- when non-null. Nullable + no default so existing rows are unaffected
-- and projects without instructions keep their cacheable prefix
-- byte-stable.
ALTER TABLE "settings"
  ADD COLUMN "voice_instructions" TEXT;
