-- Migration: draft_audit_columns_and_edit_audit
-- Adds audit timestamp columns to drafts + new draft_edit_audits table.

ALTER TABLE drafts ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;
ALTER TABLE drafts ADD COLUMN IF NOT EXISTS postponed_at TIMESTAMPTZ;
ALTER TABLE drafts ADD COLUMN IF NOT EXISTS skipped_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS draft_edit_audits (
  id          UUID        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  draft_id    UUID        NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  founder_id  UUID        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  changes     JSONB       NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS draft_edit_audits_draft_id_created_at_idx
  ON draft_edit_audits (draft_id, created_at);
