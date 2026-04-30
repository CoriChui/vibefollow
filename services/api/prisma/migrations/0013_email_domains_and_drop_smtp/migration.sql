-- Migration: email_domains_and_drop_smtp
-- (a) Creates the `domains` table 1:1 with `projects`.
-- (b) Drops `settings.smtp_credentials_encrypted` and `settings.from_address`.
--
-- Single atomic file — both DDL operations are in one transaction so the DB is
-- never left in a partial state.

-- 1. New enum for domain verification status
CREATE TYPE domain_status AS ENUM (
  'pending_dns',
  'trial_active',
  'verified',
  'verification_failed'
);

-- 2. `domains` table — one row per project (1:1 enforced by UNIQUE)
CREATE TABLE domains (
  id                        UUID        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  project_id                UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  postmark_domain_id        TEXT,
  name                      TEXT        NOT NULL,
  dkim_host                 TEXT,
  dkim_text_value           TEXT,
  return_path_cname_value   TEXT,
  dkim_verified             BOOLEAN     NOT NULL DEFAULT FALSE,
  dkim_verified_at          TIMESTAMPTZ,
  transient_send_active     BOOLEAN     NOT NULL DEFAULT TRUE,
  postmark_signature_id     TEXT,
  signature_pending_delete  BOOLEAN     NOT NULL DEFAULT FALSE,
  status                    domain_status NOT NULL DEFAULT 'pending_dns',
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT domains_project_id_unique UNIQUE (project_id)
);

-- 3. Drop SMTP columns from settings
ALTER TABLE settings
  DROP COLUMN IF EXISTS smtp_credentials_encrypted,
  DROP COLUMN IF EXISTS from_address;
