-- StripeConnection — encrypted restricted-key connection for one-time Stripe
-- customer backfill. One row per project (unique on project_id); access_token
-- is AES-256-GCM ciphertext written + read only by CryptoService.
-- Also extends import_jobs with kind + backfill_months for the Stripe backfill job.

-- Enum for import job kind (csv = default, stripe = Stripe backfill).
-- DB type name is snake_case to match the Prisma enum's @@map("import_job_kind")
-- — every other enum in this schema follows that convention.
CREATE TYPE "import_job_kind" AS ENUM ('csv', 'stripe');

-- Extend import_jobs: kind column (NOT NULL, default csv) + nullable backfill_months.
ALTER TABLE "import_jobs"
  ADD COLUMN "kind" "import_job_kind" NOT NULL DEFAULT 'csv',
  ADD COLUMN "backfill_months" INTEGER;

-- Stripe connection table.
CREATE TABLE "stripe_connections" (
  "id"                 UUID        NOT NULL DEFAULT gen_random_uuid(),
  "project_id"         UUID        NOT NULL,
  "access_token"       BYTEA       NOT NULL,
  "stripe_account_id"  TEXT        NOT NULL,
  "status"             TEXT        NOT NULL DEFAULT 'active',
  "last_backfill_at"   TIMESTAMPTZ,
  "created_at"         TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"         TIMESTAMPTZ NOT NULL,
  CONSTRAINT "stripe_connections_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "stripe_connections_project_id_key"
  ON "stripe_connections" ("project_id");

ALTER TABLE "stripe_connections"
  ADD CONSTRAINT "stripe_connections_project_id_fkey"
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
