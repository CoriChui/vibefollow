-- Migration: email_send_log_and_suppression
-- Adds EmailSendLog (full hallucination audit) and Suppression (permanent opt-out list).
-- citext extension is already enabled by migration 0003_founder_and_project.

-- Enums
CREATE TYPE "email_send_log_status" AS ENUM (
  'sent',
  'delivered',
  'opened',
  'clicked',
  'bounced',
  'complained'
);

CREATE TYPE "suppression_status" AS ENUM (
  'unsubscribe',
  'hard_bounce',
  'complaint',
  'manual'
);

-- email_send_logs: one row per outbound email, 1:1 with drafts
CREATE TABLE IF NOT EXISTS email_send_logs (
  id                  UUID                    NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  project_id          UUID                    NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  draft_id            UUID                    NOT NULL UNIQUE REFERENCES drafts(id) ON DELETE CASCADE,
  tracked_user_id     UUID                    NOT NULL REFERENCES tracked_users(id) ON DELETE CASCADE,
  to_email            TEXT                    NOT NULL,
  status              "email_send_log_status" NOT NULL DEFAULT 'sent',
  prompt              JSONB                   NOT NULL,
  retrieved_chunks    JSONB                   NOT NULL,
  llm_reasoning       TEXT                    NOT NULL,
  confidence_score    DOUBLE PRECISION        NOT NULL,
  provider_message_id TEXT,
  sent_at             TIMESTAMPTZ             NOT NULL,
  created_at          TIMESTAMPTZ             NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS email_send_logs_project_id_sent_at_idx
  ON email_send_logs (project_id, sent_at);

CREATE INDEX IF NOT EXISTS email_send_logs_tracked_user_id_sent_at_idx
  ON email_send_logs (tracked_user_id, sent_at);

-- suppressions: permanent per-project email suppression list
CREATE TABLE IF NOT EXISTS suppressions (
  id          UUID                 NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  project_id  UUID                 NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  email_lower CITEXT               NOT NULL,
  status      "suppression_status" NOT NULL,
  source      TEXT,
  reason      TEXT,
  created_at  TIMESTAMPTZ          NOT NULL DEFAULT NOW(),
  CONSTRAINT suppressions_project_id_email_lower_key UNIQUE (project_id, email_lower)
);

CREATE INDEX IF NOT EXISTS suppressions_project_id_created_at_idx
  ON suppressions (project_id, created_at);
