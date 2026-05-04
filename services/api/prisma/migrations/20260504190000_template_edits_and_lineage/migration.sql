-- Migration: template_edits_and_lineage
-- Adds parentVersionId self-relation on template_versions and a new
-- template_edits table + template_edit_kind enum.
-- Purely additive — no NOT NULL on existing rows, no backfill.

-- 1. Add parent_version_id to template_versions (nullable, self-FK).
ALTER TABLE "template_versions"
  ADD COLUMN IF NOT EXISTS "parent_version_id" UUID REFERENCES "template_versions" ("id") ON DELETE SET NULL;

-- 2. Index [template_id, parent_version_id] for lineage traversal.
CREATE INDEX IF NOT EXISTS "template_versions_template_id_parent_version_id_idx"
  ON "template_versions" ("template_id", "parent_version_id");

-- 3. Create the template_edit_kind enum.
DO $$ BEGIN
  CREATE TYPE "template_edit_kind" AS ENUM ('brand_patch', 'slot_patch', 'skeleton_swap', 'revert');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 4. Create the template_edits table.
CREATE TABLE IF NOT EXISTS "template_edits" (
  "id"                UUID        NOT NULL DEFAULT gen_random_uuid(),
  "template_id"       UUID        NOT NULL REFERENCES "templates" ("id") ON DELETE CASCADE,
  "version_id"        UUID        NOT NULL REFERENCES "template_versions" ("id") ON DELETE CASCADE,
  "parent_version_id" UUID        REFERENCES "template_versions" ("id") ON DELETE SET NULL,
  "founder_id"        UUID        NOT NULL REFERENCES "users" ("id") ON DELETE CASCADE,
  "kind"              "template_edit_kind" NOT NULL,
  "patch_json"        JSONB       NOT NULL,
  "rationale"         TEXT,
  "agent_action_id"   UUID        REFERENCES "agent_actions" ("id") ON DELETE SET NULL,
  "created_at"        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "template_edits_pkey" PRIMARY KEY ("id")
);

-- 5. Indexes on template_edits.
CREATE INDEX IF NOT EXISTS "template_edits_template_id_created_at_idx"
  ON "template_edits" ("template_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "template_edits_founder_id_created_at_idx"
  ON "template_edits" ("founder_id", "created_at" DESC);
