-- Migration: add expansion-axis trigger rules
--
-- Adds two new rule kinds for paying-customer engagement (Revenue Manager
-- positioning):
--
--   * plan_limit_upsell — fires when a paying user approaches a plan cap
--     (e.g. 80% of their seats / API calls / storage quota), prompting an
--     upgrade conversation.
--   * renewal_reminder  — fires N days before subscription renewal so the
--     founder can reach out before the auto-charge (also satisfies the FTC
--     and California auto-renewal disclosure requirements).
--
-- Both values added to both enums:
--   * trigger_rule_kind — the rule definitions in trigger_rule_configs.
--   * trigger_rule      — the per-draft `triggerRule` discriminator.
--
-- ALTER TYPE … ADD VALUE is safe in a transaction on Postgres 12+.

ALTER TYPE "trigger_rule_kind" ADD VALUE IF NOT EXISTS 'plan_limit_upsell';
ALTER TYPE "trigger_rule_kind" ADD VALUE IF NOT EXISTS 'renewal_reminder';

ALTER TYPE "trigger_rule" ADD VALUE IF NOT EXISTS 'plan_limit_upsell';
ALTER TYPE "trigger_rule" ADD VALUE IF NOT EXISTS 'renewal_reminder';
