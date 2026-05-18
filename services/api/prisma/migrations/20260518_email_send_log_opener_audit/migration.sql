-- REQ-101 per-recipient opener audit (cohort plan §3.8 — closes the
-- per-recipient Haiku-opener audit gap on the cohort_with_opener path).
--
-- At send time, SendOrchestrator copies the opener context (prompt,
-- completion, self-reported confidence) from `drafts.opener_context` into
-- these new columns on `email_send_logs`, inside the same transaction as
-- the pending → auto_sent status flip. `merge_tag_context` denormalises the
-- merge-tag values used to compile the recipient's body so the per-send
-- audit row is self-contained — no LEFT JOIN to (potentially deleted)
-- cohort_drafts is needed to reconstruct what was sent.
--
-- All four columns are NULLABLE: legacy rows pre-2026-05-18 stay NULL, and
-- on the `cohort_only` strategy the three opener_* columns are NULL by
-- design (no per-recipient opener call ran). `merge_tag_context` is still
-- populated on cohort_only sends — the merge-tag substitution always
-- happens at materialization time.

-- AlterTable: drafts gains opener_context (write site — captured at
-- materializeDraft() time in CohortOrchestrator on cohort_with_opener).
ALTER TABLE "drafts" ADD COLUMN "opener_context" JSONB;

-- AlterTable: email_send_logs gains the four denormalised audit columns
-- read at send-tx-commit time.
ALTER TABLE "email_send_logs"
  ADD COLUMN "opener_prompt" TEXT,
  ADD COLUMN "opener_completion" TEXT,
  ADD COLUMN "opener_confidence" DOUBLE PRECISION,
  ADD COLUMN "merge_tag_context" JSONB;
