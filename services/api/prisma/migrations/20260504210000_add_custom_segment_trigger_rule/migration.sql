-- Migration: add_custom_segment_trigger_rule
-- Additive only — adds custom_segment value to the trigger_rule Postgres enum.
-- ALTER TYPE … ADD VALUE is safe in a transaction on Postgres 12+ (including PG16).

ALTER TYPE "trigger_rule" ADD VALUE IF NOT EXISTS 'custom_segment';
