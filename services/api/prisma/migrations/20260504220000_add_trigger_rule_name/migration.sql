-- Add name column to trigger_rule_configs (nullable → default empty string for existing rows)
ALTER TABLE "trigger_rule_configs" ADD COLUMN "name" VARCHAR(120) NOT NULL DEFAULT '';
