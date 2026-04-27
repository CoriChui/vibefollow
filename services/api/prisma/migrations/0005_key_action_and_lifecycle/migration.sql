CREATE TABLE key_actions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  event_names     TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  required_count  INTEGER NOT NULL DEFAULT 1,
  weight          INTEGER NOT NULL DEFAULT 1,
  position        INTEGER NOT NULL DEFAULT 0,
  is_conversion   BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX key_actions_project_id_name_key ON key_actions(project_id, name);

CREATE INDEX key_actions_project_id_idx ON key_actions(project_id);
