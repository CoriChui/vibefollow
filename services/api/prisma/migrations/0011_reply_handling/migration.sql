-- Migration: reply_handling
-- Adds the replies table (inbound email replies from tracked users) and
-- a negatively_replied_at column to tracked_users.

-- Enums
CREATE TYPE "reply_state" AS ENUM (
  'received',
  'analysed',
  'failed'
);

CREATE TYPE "reply_tone" AS ENUM (
  'positive',
  'neutral',
  'negative'
);

-- Add negatively_replied_at to tracked_users
ALTER TABLE tracked_users
  ADD COLUMN IF NOT EXISTS negatively_replied_at TIMESTAMPTZ;

-- replies: one row per inbound email reply received via Postmark inbound webhook
CREATE TABLE IF NOT EXISTS replies (
  id                  UUID        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  project_id          UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  tracked_user_id     UUID        NOT NULL REFERENCES tracked_users(id) ON DELETE CASCADE,
  draft_id            UUID        REFERENCES drafts(id) ON DELETE SET NULL,
  provider_message_id TEXT,
  in_reply_to         TEXT,
  "references"        TEXT,
  from_email          TEXT        NOT NULL,
  subject             TEXT,
  body_text           TEXT        NOT NULL,
  body_html           TEXT,
  headers_raw         JSONB       NOT NULL,
  state               "reply_state" NOT NULL DEFAULT 'received',
  tone                "reply_tone",
  tone_reasoning      TEXT,
  analysed_at         TIMESTAMPTZ,
  received_at         TIMESTAMPTZ NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS replies_project_id_received_at_idx
  ON replies (project_id, received_at DESC);

CREATE INDEX IF NOT EXISTS replies_tracked_user_id_received_at_idx
  ON replies (tracked_user_id, received_at DESC);

CREATE INDEX IF NOT EXISTS replies_provider_message_id_idx
  ON replies (provider_message_id);
