-- Free-form rationale the model emits alongside a self-escalation, split out
-- from `escalation_reason` so the reason column can stay a closed enum.
-- Capped at 500 chars at the application boundary (LlmDraftOutputSchema).
ALTER TABLE "drafts"
  ADD COLUMN "escalation_notes" TEXT;
