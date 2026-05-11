-- Phase 4c (cohort plan v3): flip the default draft_generation_strategy for
-- NEW projects from 'per_user_sonnet' to 'cohort_with_opener'. Existing
-- project rows are untouched — only INSERTs without an explicit column value
-- pick up the new default.

ALTER TABLE "settings"
  ALTER COLUMN "draft_generation_strategy" SET DEFAULT 'cohort_with_opener';
