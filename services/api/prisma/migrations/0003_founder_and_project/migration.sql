CREATE EXTENSION IF NOT EXISTS citext;

CREATE TYPE founder_status AS ENUM ('active', 'disabled');

CREATE TYPE project_status AS ENUM ('active', 'paused_bounce', 'paused_spam', 'paused_manual');

CREATE TABLE users (
  id            UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  email         CITEXT        NOT NULL UNIQUE,
  password_hash TEXT,
  google_sub    TEXT          UNIQUE,
  name          TEXT,
  avatar_url    TEXT,
  status        founder_status NOT NULL DEFAULT 'active',
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE TABLE projects (
  id          UUID           PRIMARY KEY DEFAULT gen_random_uuid(),
  founder_id  UUID           NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT           NOT NULL,
  timezone    TEXT           NOT NULL,
  status      project_status NOT NULL DEFAULT 'active',
  created_at  TIMESTAMPTZ    NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ    NOT NULL DEFAULT now()
);

CREATE INDEX projects_founder_id_idx ON projects(founder_id);
