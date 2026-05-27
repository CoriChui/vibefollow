-- Setting columns for the redesigned email footer + CAN-SPAM compliance.
--
-- See docs/email-footer-2026-05-27.md for the full spec. Four new
-- nullable columns on settings, populated via the upcoming
-- /projects/:id/settings/email-footer UI (steps 6-8 of the spec).
--
-- IF NOT EXISTS on every ADD COLUMN so this migration is idempotent —
-- if a prior partial deploy or migrate dev added a column, re-running
-- here is a no-op rather than failing the whole transaction. CHECK
-- constraints are wrapped in DO blocks for the same reason (Postgres
-- ADD CONSTRAINT IF NOT EXISTS doesn't exist for CHECK constraints).
--
-- No backfill: every existing project keeps sending. The
-- mailing_address compliance gate lives in the send-orchestrator
-- layer (step 5 of the spec), not at the DB level — so introducing
-- the column NULL-able now and enforcing presence in code lets us
-- ship the schema without blocking in-flight sends.

ALTER TABLE "settings"
  ADD COLUMN IF NOT EXISTS "brand_logo_url"   TEXT,
  ADD COLUMN IF NOT EXISTS "brand_tagline"    TEXT,
  ADD COLUMN IF NOT EXISTS "brand_socials"    JSONB,
  ADD COLUMN IF NOT EXISTS "mailing_address"  TEXT;

-- Length caps to mirror the DTO-level validation. Founders type these
-- into a settings form; oversized values would either truncate
-- silently in the rendered footer or push the email body over the
-- per-render token budget. Enforce at the DB so we never persist past
-- the limit even if a controller forgets the DTO.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'settings_brand_tagline_len_check'
  ) THEN
    ALTER TABLE "settings"
      ADD CONSTRAINT "settings_brand_tagline_len_check"
      CHECK ("brand_tagline" IS NULL OR length("brand_tagline") <= 80);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'settings_mailing_address_len_check'
  ) THEN
    ALTER TABLE "settings"
      ADD CONSTRAINT "settings_mailing_address_len_check"
      CHECK ("mailing_address" IS NULL OR length("mailing_address") <= 200);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'settings_brand_logo_url_len_check'
  ) THEN
    ALTER TABLE "settings"
      ADD CONSTRAINT "settings_brand_logo_url_len_check"
      CHECK ("brand_logo_url" IS NULL OR length("brand_logo_url") <= 2048);
  END IF;
END $$;
