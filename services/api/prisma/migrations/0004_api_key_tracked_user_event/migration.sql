CREATE TYPE api_key_status AS ENUM ('active', 'revoked');

CREATE TYPE lifecycle_stage AS ENUM ('signed_up', 'onboarding', 'activated', 'converted', 'at_risk', 'churned', 'unsubscribed');

CREATE TABLE api_keys (
  id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID          NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        TEXT          NOT NULL,
  key_hash    TEXT          NOT NULL UNIQUE,
  last_4      TEXT          NOT NULL,
  status      api_key_status NOT NULL DEFAULT 'active',
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
  revoked_at  TIMESTAMPTZ
);

CREATE INDEX api_keys_project_id_idx ON api_keys(project_id);

CREATE TABLE tracked_users (
  id               UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       UUID            NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  external_user_id TEXT            NOT NULL,
  email            CITEXT,
  timezone         TEXT,
  traits           JSONB           NOT NULL DEFAULT '{}'::jsonb,
  lifecycle_stage  lifecycle_stage NOT NULL DEFAULT 'signed_up',
  engagement_score INTEGER         NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ     NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ     NOT NULL DEFAULT now(),
  last_event_at    TIMESTAMPTZ
);

CREATE UNIQUE INDEX tracked_users_project_id_external_user_id_key ON tracked_users(project_id, external_user_id);

CREATE INDEX tracked_users_project_id_last_event_at_idx ON tracked_users(project_id, last_event_at);

CREATE TABLE events (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tracked_user_id UUID        NOT NULL REFERENCES tracked_users(id) ON DELETE CASCADE,
  project_id      UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name            TEXT        NOT NULL,
  properties      JSONB       NOT NULL DEFAULT '{}'::jsonb,
  occurred_at     TIMESTAMPTZ NOT NULL,
  received_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX events_project_id_occurred_at_idx ON events(project_id, occurred_at);

CREATE INDEX events_tracked_user_id_occurred_at_idx ON events(tracked_user_id, occurred_at);
