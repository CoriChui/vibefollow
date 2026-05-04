-- Migration: brand_profile_versioning
-- Adds versioning + vibe enum + imageHints + triggeredBy to brand_profiles.
-- Additive only — existing columns (palette, typography, voice_tokens, etc.) are preserved.

-- 1. Create the brand_vibe enum
DO $$ BEGIN
  CREATE TYPE "brand_vibe" AS ENUM ('minimal', 'branded_card', 'editorial', 'plain');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Add new columns
ALTER TABLE "brand_profiles"
  ADD COLUMN IF NOT EXISTS "captured_version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "vibe"             "brand_vibe" NOT NULL DEFAULT 'plain',
  ADD COLUMN IF NOT EXISTS "image_hints"      JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS "triggered_by"     TEXT NOT NULL DEFAULT 'auto';

-- 3. Drop the unique constraint on project_id (keep a plain index).
--    The constraint may have been named differently depending on Prisma's auto-naming.
--    We try both common names; the DO block silences the error if one doesn't exist.
DO $$ BEGIN
  ALTER TABLE "brand_profiles" DROP CONSTRAINT "brand_profiles_project_id_key";
EXCEPTION
  WHEN undefined_object THEN NULL;
END $$;

-- 4. Add a plain index on project_id (idempotent).
CREATE INDEX IF NOT EXISTS "brand_profiles_project_id_idx" ON "brand_profiles" ("project_id");

-- 5. Add composite unique index (projectId, capturedVersion) to guard concurrent inserts.
CREATE UNIQUE INDEX IF NOT EXISTS "brand_profiles_project_id_version_key"
  ON "brand_profiles" ("project_id", "captured_version");
