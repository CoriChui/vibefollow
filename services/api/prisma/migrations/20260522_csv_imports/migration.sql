-- CSV import infrastructure: ImportJob lifecycle, blob storage, per-row
-- errors, and the suppress_triggers_until watermark on tracked_users.

-- ---------------------------------------------------------------------------
-- TrackedUser: suppress_triggers_until
-- Set by CSV import (and future connectors) when a user is bulk-loaded.
-- Rule matchers skip users whose suppress_triggers_until > rule.cutoff.
-- Cleared automatically when a fresh event lands (occurred_at > the watermark).
-- ---------------------------------------------------------------------------
ALTER TABLE "tracked_users"
    ADD COLUMN "suppress_triggers_until" TIMESTAMPTZ;

-- ---------------------------------------------------------------------------
-- ImportJobStatus enum
-- ---------------------------------------------------------------------------
CREATE TYPE "import_job_status" AS ENUM (
    'queued',
    'parsing',
    'mapping_pending',
    'importing',
    'completed',
    'failed',
    'cancelled'
);

-- ---------------------------------------------------------------------------
-- import_jobs
-- ---------------------------------------------------------------------------
CREATE TABLE "import_jobs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "founder_id" UUID NOT NULL,
    "status" "import_job_status" NOT NULL DEFAULT 'queued',
    "filename" VARCHAR(255) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "detected_headers" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "ai_mapping_json" JSONB,
    "column_mapping_json" JSONB,
    "fire_welcome_emails" BOOLEAN NOT NULL DEFAULT false,
    "rows_total" INTEGER NOT NULL DEFAULT 0,
    "rows_created" INTEGER NOT NULL DEFAULT 0,
    "rows_updated" INTEGER NOT NULL DEFAULT 0,
    "rows_skipped" INTEGER NOT NULL DEFAULT 0,
    "rows_errored" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMPTZ,
    "finished_at" TIMESTAMPTZ,
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "import_jobs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "import_jobs_project_id_created_at_idx"
    ON "import_jobs" ("project_id", "created_at" DESC);

CREATE INDEX "import_jobs_status_idx"
    ON "import_jobs" ("status");

ALTER TABLE "import_jobs"
    ADD CONSTRAINT "import_jobs_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "projects" ("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "import_jobs"
    ADD CONSTRAINT "import_jobs_founder_id_fkey"
    FOREIGN KEY ("founder_id") REFERENCES "users" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- import_job_blobs
-- 1:1 with import_jobs but separate so list queries don't drag the blob.
-- ---------------------------------------------------------------------------
CREATE TABLE "import_job_blobs" (
    "import_job_id" UUID NOT NULL,
    "data" BYTEA NOT NULL,
    "error_csv" BYTEA,
    CONSTRAINT "import_job_blobs_pkey" PRIMARY KEY ("import_job_id")
);

ALTER TABLE "import_job_blobs"
    ADD CONSTRAINT "import_job_blobs_import_job_id_fkey"
    FOREIGN KEY ("import_job_id") REFERENCES "import_jobs" ("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- import_row_errors
-- Per-row validation failures, normalized for paginated display.
-- ---------------------------------------------------------------------------
CREATE TABLE "import_row_errors" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "import_job_id" UUID NOT NULL,
    "row_number" INTEGER NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "message" VARCHAR(400) NOT NULL,
    "field" VARCHAR(64),
    "raw_row" JSONB NOT NULL,
    CONSTRAINT "import_row_errors_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "import_row_errors_import_job_id_row_number_idx"
    ON "import_row_errors" ("import_job_id", "row_number");

ALTER TABLE "import_row_errors"
    ADD CONSTRAINT "import_row_errors_import_job_id_fkey"
    FOREIGN KEY ("import_job_id") REFERENCES "import_jobs" ("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
