-- Drop the legacy `mjml_skeleton` column from `templates`.
--
-- This column cached the per-template MJML skeleton source string for
-- the v1 slot-fill renderer. The v2 component pipeline composes MJML at
-- render time from `slot_defaults.composition`, so the cached source has
-- been unused since the renderer cutover. Application-side writes have
-- already been pinned to the empty string for two prior releases; this
-- migration removes the column entirely.

ALTER TABLE "templates" DROP COLUMN "mjml_skeleton";
