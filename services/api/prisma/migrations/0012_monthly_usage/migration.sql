-- Migration: monthly_usage
-- Adds the monthly_usages table for per-project monthly metrics rollup.
-- Re-computed nightly by the metering cron job.

-- monthly_usages: one row per (project, year_month) combination
CREATE TABLE IF NOT EXISTS monthly_usages (
  id               UUID        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  project_id       UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  year_month       VARCHAR(7)  NOT NULL,
  emails_sent      INTEGER     NOT NULL DEFAULT 0,
  drafts_queued    INTEGER     NOT NULL DEFAULT 0,
  replies_received INTEGER     NOT NULL DEFAULT 0,
  recomputed_at    TIMESTAMPTZ
);

-- Unique constraint: one row per (project, month)
CREATE UNIQUE INDEX IF NOT EXISTS monthly_usages_project_id_year_month_key
  ON monthly_usages (project_id, year_month);

-- Descending composite index for efficient "latest month first" queries
CREATE INDEX IF NOT EXISTS monthly_usages_project_id_year_month_desc_idx
  ON monthly_usages (project_id, year_month DESC);
