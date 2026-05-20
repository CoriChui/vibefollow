-- Phase 4 #3: Voice fine-tuning (Scale tier).
-- Three new columns on brand_profiles store the analyzed voice profile.
-- voice_fine_tune holds the structured pattern extraction; sample_count and
-- analyzed_at give the UI enough context to render "Trained on N emails on
-- {date}" + a Retrain button.

ALTER TABLE "brand_profiles"
  ADD COLUMN "voice_fine_tune"      JSONB,
  ADD COLUMN "voice_sample_count"   INTEGER,
  ADD COLUMN "voice_analyzed_at"    TIMESTAMPTZ;
