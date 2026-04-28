-- Migration: 0007_ai_engine_schema
-- Adds AI engine entities: draft_status, frequency_preset, trigger_rule,
-- trigger_rule_run_status enums; settings, drafts, trigger_rule_runs tables;
-- and manually_disabled column on tracked_users.

CREATE TYPE draft_status AS ENUM (
  'pending',
  'approved',
  'edited',
  'auto_sent',
  'postponed',
  'skipped',
  'escalated',
  'expired'
);

CREATE TYPE frequency_preset AS ENUM (
  'lite',
  'balanced',
  'aggressive'
);

CREATE TYPE trigger_rule AS ENUM (
  'welcome',
  'onboarding_stall',
  'activation_nudge',
  'feature_highlight',
  'at_risk_winback',
  'churned_reactivation',
  'trial_expiring',
  'upsell_ready'
);

CREATE TYPE trigger_rule_run_status AS ENUM (
  'scheduled',
  'completed',
  'failed'
);

-- Add manually_disabled to tracked_users
ALTER TABLE tracked_users
  ADD COLUMN manually_disabled BOOLEAN NOT NULL DEFAULT FALSE;

-- Project-level AI engine settings (one row per project)
CREATE TABLE settings (
  id                  UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          UUID            NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  frequency_preset    frequency_preset NOT NULL DEFAULT 'balanced',
  deadline_hours      INTEGER         NOT NULL DEFAULT 24,
  quiet_hours_start   INTEGER         NOT NULL DEFAULT 22,
  quiet_hours_end     INTEGER         NOT NULL DEFAULT 8,
  created_at          TIMESTAMPTZ     NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ     NOT NULL DEFAULT now()
);

-- AI-generated email drafts
CREATE TABLE drafts (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id        UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  tracked_user_id   UUID        NOT NULL REFERENCES tracked_users(id) ON DELETE CASCADE,
  trigger_rule      trigger_rule NOT NULL,
  status            draft_status NOT NULL DEFAULT 'pending',
  subject           TEXT,
  body_html         TEXT,
  body_text         TEXT,
  cta_text          TEXT,
  cta_url           TEXT,
  reasoning         TEXT,
  confidence        DOUBLE PRECISION,
  escalate_to_human BOOLEAN     NOT NULL DEFAULT FALSE,
  escalation_reason TEXT,
  deadline_at       TIMESTAMPTZ,
  sent_at           TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX drafts_project_id_status_idx ON drafts(project_id, status);
CREATE INDEX drafts_tracked_user_id_created_at_idx ON drafts(tracked_user_id, created_at);

-- Trigger-rule cron run records (one per project per hourly tick)
CREATE TABLE trigger_rule_runs (
  id              UUID                    PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      UUID                    NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status          trigger_rule_run_status NOT NULL DEFAULT 'scheduled',
  drafts_emitted  INTEGER                 NOT NULL DEFAULT 0,
  error_message   TEXT,
  started_at      TIMESTAMPTZ             NOT NULL DEFAULT now(),
  finished_at     TIMESTAMPTZ
);

CREATE INDEX trigger_rule_runs_project_id_started_at_idx ON trigger_rule_runs(project_id, started_at);
