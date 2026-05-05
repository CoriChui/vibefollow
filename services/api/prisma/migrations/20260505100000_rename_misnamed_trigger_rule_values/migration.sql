-- Migration: rename misnamed trigger-rule enum values
--
-- Two of the original 8 standard rule kinds were named for the slot they were
-- *planned* to fill rather than the matcher actually written:
--
--   * `upsell_ready`     -> implemented as PaymentFailedRule (dunning)
--   * `feature_highlight`-> implemented as ConversionPushRule (mid-trial nudge)
--
-- Rename both values in both enums (`trigger_rule_kind` for trigger_rule_configs,
-- `trigger_rule` for drafts.trigger_rule) so the schema describes what the code
-- actually does. ALTER TYPE … RENAME VALUE is a metadata-only operation in
-- Postgres — existing rows referencing the old names are transparently updated.
--
-- Safe in a single transaction on Postgres 12+.

ALTER TYPE "trigger_rule_kind" RENAME VALUE 'upsell_ready' TO 'payment_failed';
ALTER TYPE "trigger_rule_kind" RENAME VALUE 'feature_highlight' TO 'conversion_push';

ALTER TYPE "trigger_rule" RENAME VALUE 'upsell_ready' TO 'payment_failed';
ALTER TYPE "trigger_rule" RENAME VALUE 'feature_highlight' TO 'conversion_push';
