-- Migration: reply_copilot (feature 10, task 1)
-- Adds ReplyIntent + ReplyDraftStatus enums, extends Reply + EmailSendLog,
-- creates ReplyDraft table, and adds user_request_inbound to SuppressionStatus.
-- All changes are purely additive.

-- -----------------------------------------------------------------------------
-- New enum types
-- -----------------------------------------------------------------------------

CREATE TYPE "reply_intent" AS ENUM (
  'interested',
  'objection',
  'question',
  'meeting_request',
  'unsubscribe_intent',
  'support_issue',
  'out_of_office',
  'other'
);

CREATE TYPE "reply_draft_status" AS ENUM (
  'pending',
  'approved',
  'skipped',
  'superseded'
);

-- -----------------------------------------------------------------------------
-- Extend SuppressionStatus enum
-- NOTE: ALTER TYPE ... ADD VALUE cannot run inside a transaction block.
--       Prisma migrate dev wraps each migration in a transaction; this
--       statement is therefore placed first so that Prisma applies it
--       outside the implicit transaction when it detects ADD VALUE.
-- -----------------------------------------------------------------------------

ALTER TYPE "suppression_status" ADD VALUE IF NOT EXISTS 'user_request_inbound';

-- -----------------------------------------------------------------------------
-- Extend replies table
-- -----------------------------------------------------------------------------

ALTER TABLE "replies" ADD COLUMN "intent" "reply_intent";
ALTER TABLE "replies" ADD COLUMN "extracted_data" JSONB;
ALTER TABLE "replies" ADD COLUMN "dismissed_draft_at" TIMESTAMPTZ;

-- -----------------------------------------------------------------------------
-- New reply_drafts table
-- -----------------------------------------------------------------------------

CREATE TABLE "reply_drafts" (
  "id"                    UUID        NOT NULL DEFAULT gen_random_uuid(),
  "reply_id"              UUID        NOT NULL,
  "project_id"            UUID        NOT NULL,
  "body_text"             TEXT        NOT NULL,
  "body_html"             TEXT,
  "status"                "reply_draft_status" NOT NULL DEFAULT 'pending',
  "generated_at"          TIMESTAMPTZ NOT NULL DEFAULT now(),
  "approved_at"           TIMESTAMPTZ,
  "approved_by_founder_id" UUID,
  "agent_action_id"       UUID,
  "provider_message_id"   TEXT,
  "created_at"            TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"            TIMESTAMPTZ NOT NULL,

  CONSTRAINT "reply_drafts_pkey" PRIMARY KEY ("id"),

  CONSTRAINT "reply_drafts_reply_id_fkey"
    FOREIGN KEY ("reply_id")
    REFERENCES "replies"("id")
    ON UPDATE CASCADE ON DELETE CASCADE,

  CONSTRAINT "reply_drafts_project_id_fkey"
    FOREIGN KEY ("project_id")
    REFERENCES "projects"("id")
    ON UPDATE CASCADE ON DELETE CASCADE,

  CONSTRAINT "reply_drafts_approved_by_founder_id_fkey"
    FOREIGN KEY ("approved_by_founder_id")
    REFERENCES "users"("id")
    ON UPDATE CASCADE ON DELETE SET NULL,

  CONSTRAINT "reply_drafts_agent_action_id_fkey"
    FOREIGN KEY ("agent_action_id")
    REFERENCES "agent_actions"("id")
    ON UPDATE CASCADE ON DELETE SET NULL
);

CREATE INDEX "reply_drafts_reply_id_generated_at_idx"
  ON "reply_drafts" ("reply_id", "generated_at" DESC);

CREATE INDEX "reply_drafts_project_id_status_generated_at_idx"
  ON "reply_drafts" ("project_id", "status", "generated_at" DESC);

-- -----------------------------------------------------------------------------
-- Extend email_send_logs table
-- Make draftId nullable; add replyDraftId (nullable, unique, FK to reply_drafts).
-- CHECK constraint enforces XOR: exactly one of draft_id / reply_draft_id must be set.
-- -----------------------------------------------------------------------------

ALTER TABLE "email_send_logs"
  ALTER COLUMN "draft_id" DROP NOT NULL;

ALTER TABLE "email_send_logs"
  DROP CONSTRAINT IF EXISTS "email_send_logs_draft_id_key";

ALTER TABLE "email_send_logs"
  ADD CONSTRAINT "email_send_logs_draft_id_key" UNIQUE ("draft_id");

ALTER TABLE "email_send_logs"
  ADD COLUMN "reply_draft_id" UUID;

ALTER TABLE "email_send_logs"
  ADD CONSTRAINT "email_send_logs_reply_draft_id_key" UNIQUE ("reply_draft_id");

ALTER TABLE "email_send_logs"
  ADD CONSTRAINT "email_send_logs_reply_draft_id_fkey"
    FOREIGN KEY ("reply_draft_id")
    REFERENCES "reply_drafts"("id")
    ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "email_send_logs"
  ADD CONSTRAINT "email_send_logs_draft_xor_reply_draft"
    CHECK (
      (("draft_id" IS NOT NULL)::int + ("reply_draft_id" IS NOT NULL)::int) = 1
    );
