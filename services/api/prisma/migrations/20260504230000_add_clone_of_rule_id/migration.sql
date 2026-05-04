-- Migration: add clone_of_rule_id self-FK to trigger_rule_configs
-- Allows tracking clone lineage for custom_segment rules.

ALTER TABLE "trigger_rule_configs" ADD COLUMN "clone_of_rule_id" UUID;

ALTER TABLE "trigger_rule_configs"
  ADD CONSTRAINT "trigger_rule_configs_clone_of_rule_id_fkey"
  FOREIGN KEY ("clone_of_rule_id")
  REFERENCES "trigger_rule_configs"("id")
  ON UPDATE CASCADE
  ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS "trigger_rule_configs_clone_of_rule_id_idx"
  ON "trigger_rule_configs" ("clone_of_rule_id");
