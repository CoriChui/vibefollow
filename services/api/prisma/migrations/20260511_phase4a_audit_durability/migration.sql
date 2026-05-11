-- Phase 4a (cohort plan v3): switch Draft.cohort_draft_id FK from
-- ON DELETE SetNull to ON DELETE RESTRICT. Pairs with the SendOrchestrator
-- change that denormalizes cohort prompt/retrievals/reasoning/confidence
-- into email_send_logs at send-tx-commit time. Cleanup must now check that
-- no recent Drafts reference the cohort row before deleting.

ALTER TABLE "drafts" DROP CONSTRAINT "drafts_cohort_draft_id_fkey";
ALTER TABLE "drafts"
  ADD CONSTRAINT "drafts_cohort_draft_id_fkey"
  FOREIGN KEY ("cohort_draft_id") REFERENCES "cohort_drafts"("id") ON DELETE RESTRICT;
