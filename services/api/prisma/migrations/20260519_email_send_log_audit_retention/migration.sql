-- REQ-101 audit retention: email_send_logs must outlive both its upstream
-- TrackedUser (right-to-be-forgotten / synthetic-cleanup deletes) AND its
-- upstream Draft (queue pruning, deletion-via-cascade of a parent). The
-- canonical hallucination log lives on email_send_logs (prompt,
-- retrieved_chunks, llm_reasoning, confidence_score). Before this migration,
-- both FKs cascaded — deleting either parent silently destroyed the audit.
--
-- After this migration:
--   - tracked_user_id becomes NULLABLE; FK switches to ON DELETE SET NULL.
--     The send-time email address (to_email) and all REQ-101 fields stay
--     intact on the row, so the audit is reconstructible even after the
--     user is forgotten.
--   - draft_id was already NULLABLE; FK switches from ON DELETE CASCADE to
--     ON DELETE SET NULL. Deleting a draft no longer destroys the proof
--     of what was sent.

-- 1. Drop existing FK constraints with their CASCADE behavior.
ALTER TABLE "email_send_logs" DROP CONSTRAINT "email_send_logs_tracked_user_id_fkey";
ALTER TABLE "email_send_logs" DROP CONSTRAINT "email_send_logs_draft_id_fkey";

-- 2. Make tracked_user_id nullable so SET NULL has a target value.
ALTER TABLE "email_send_logs" ALTER COLUMN "tracked_user_id" DROP NOT NULL;

-- 3. Re-create both FKs with SET NULL.
ALTER TABLE "email_send_logs"
  ADD CONSTRAINT "email_send_logs_tracked_user_id_fkey"
  FOREIGN KEY ("tracked_user_id")
  REFERENCES "tracked_users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "email_send_logs"
  ADD CONSTRAINT "email_send_logs_draft_id_fkey"
  FOREIGN KEY ("draft_id")
  REFERENCES "drafts"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
