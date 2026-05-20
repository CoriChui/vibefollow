-- Phase 4 #2: A/B subject-line testing (Growing+ plans).
-- drafts.subject_alt holds the alternative subject candidate generated
-- alongside the primary; email_send_logs.subject_variant records which
-- variant was actually sent ('A' = primary, 'B' = alt). Analytics
-- aggregates open rate per variant from these columns + the existing
-- status='opened' flag set by the Postmark Open webhook.

ALTER TABLE "drafts"
  ADD COLUMN "subject_alt" TEXT;

ALTER TABLE "email_send_logs"
  ADD COLUMN "subject_variant" VARCHAR(1);

-- Index supports the per-variant open-rate aggregation in analytics.
CREATE INDEX "email_send_logs_project_id_subject_variant_sent_at_idx"
  ON "email_send_logs" ("project_id", "subject_variant", "sent_at")
  WHERE "subject_variant" IS NOT NULL;
