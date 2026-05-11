-- REQ-101 (per-user-mode hallucination-log durability):
-- Add nullable JSONB columns to capture the prompt context + RAG retrievals
-- that drove a draft's generation. SendOrchestrator falls back to these on
-- default-context construction so the email_send_logs row's hallucination
-- block is no longer half-populated (was: prompt={}, retrieved_chunks=[]).
--
-- Pairs with Phase 4a's cohort-side denormalization — together they close
-- the REQ-101 audit-trail gap across all four generation strategies.

ALTER TABLE "drafts"
  ADD COLUMN "prompt" JSONB,
  ADD COLUMN "retrieved_chunks" JSONB;
