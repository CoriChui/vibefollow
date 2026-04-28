-- Migration: 0008_extend_setting_for_draft_queue
-- Adds autopilot + email-envelope columns to the settings table and flips
-- deadline_hours default to 3 for new rows. Existing rows are NOT touched.

-- Add auto_send_enabled column (autopilot flag, ON by default)
ALTER TABLE settings
  ADD COLUMN IF NOT EXISTS auto_send_enabled BOOLEAN NOT NULL DEFAULT TRUE;

-- Add from_address column (optional sender envelope address)
ALTER TABLE settings
  ADD COLUMN IF NOT EXISTS from_address TEXT;

-- Add reply_to column (optional reply-to envelope address)
ALTER TABLE settings
  ADD COLUMN IF NOT EXISTS reply_to TEXT;

-- Add smtp_credentials_encrypted column (opaque AES-256-GCM ciphertext; feature 08 populates this)
ALTER TABLE settings
  ADD COLUMN IF NOT EXISTS smtp_credentials_encrypted BYTEA;

-- Flip deadline_hours default to 3h for new rows.
-- CRITICAL: This is a schema default change only — no UPDATE statement.
-- Existing rows retain their previously-stored deadline_hours value.
ALTER TABLE settings
  ALTER COLUMN deadline_hours SET DEFAULT 3;
