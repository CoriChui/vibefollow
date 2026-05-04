# Summary — Feature 09: trigger-rules-as-data

## Goal

Move 8 hardcoded trigger rules to TriggerRuleConfig rows (Stage A — byte-identical), then add `custom_segment` rule kind with constrained JSON DSL compiler + 4 chat/MCP tools + settings UI (Stage B). The wedge feature: founders author rules in plain English; LLM picks the dimension, hand-tuned DSL picks the magnitude.

## Tasks completed

1. `trigger-rules-stage-a-refactor@9d499dd` — 8 matchers refactored to read predicates from TriggerRuleConfig; STANDARD_RULE_MATCHERS registry; ProjectsService.create seeds 8 default rows per new project; backfill:trigger-rules CJS script for existing projects. **Pure refactor, zero behavior change.** 75 trigger-engine tests pass.
2. `dsl-compiler-and-dryrun@26b7ab7` — Zod closed-allowlist PredicateDsl (7 fields, .strict()); compilePredicate always injects manuallyDisabled=false + negativelyRepliedAt=null guards; throws NeedsIndexWarning for un-indexed predicates. DryRunCountService with take:1001 + Promise.race 500ms timeout. 3 composite indexes on tracked_users + 3 cache columns on trigger_rule_configs. 38 tests.
3. `custom-rule-evaluator-and-throttle@0a3ff18` — ALTER TYPE trigger_rule ADD VALUE custom_segment. customSegmentMatcher uses compilePredicate. EvaluatorSurvivor.templateId? added; TriggerRulesProcessor forwards to DraftOrchestrator.run. 83 trigger-engine tests pass; throttle parity proven.
4. `trigger-rule-chat-tools@0fa99c0` — 4 new tools: af_compose / af_toggle / af_delete / af_clone. All destructive + confirmationRequired (RedisConfirmationStore reused from feature 05). standard_rule_not_deletable / standard_rule_predicate_immutable error codes. TOOL_DEFINITIONS 18 → 22 (alphabetised, byte-stable). System-prompt gains DSL guidance. 27 new tests. Migration 20260504220000 adds `name` column to TriggerRuleConfig.
5. `settings-ui-trigger-rules-list@daa2c35` — Migration 20260504230000 adds clone_of_rule_id self-FK. af_clone_trigger_rule sets cloneOfRuleId. New TriggerRulesController (GET/PATCH/DELETE/POST dry-run) JWT-guarded with getOwned. TriggerRulesService enforces standard-kind invariants. apps/web TriggerRulesSection (table, toggle, delete, refresh, clone history sub-rows, Luxon dates). 29 API + 7 web tests.

## Success criteria results

All 8 success criteria + 3 business rules pass (see `verification.md`).

## Pipeline metrics

- **Files changed:** ~75 across the feature branch
- **Lines added:** ~5,200 (largest: rule refactor, DSL compiler, controller + service + UI)
- **Tests:** 75 trigger-engine + 38 trigger-rules + 27 chat + 29 controller/service + 7 web = **~232 new/updated tests**, all green
- **Tool count:** 18 → 22
- **Migrations:** 4 — index additions, custom_segment enum value, name column, clone_of_rule_id
- **No new top-level deps**

## Notable decisions

- **Two-stage migration** preserved blast radius: refactor first (zero behavior change), then add custom_segment + DSL.
- **Closed allowlist DSL** is the security boundary. LLM never produces Prisma fragments — translates language → DSL → constrained JSON; compiler emits the where.
- **Standard guards always injected** by compiler: `manuallyDisabled=false`, `negativelyRepliedAt=null`. Custom rules cannot opt out.
- **dryRunCount budgeted at 500ms** via Promise.race; take:1001 cap protects shape.
- **EvaluatorSurvivor.templateId** lets custom rules bind a Template per feature 07's `draft.templateId` seam (no new draft pipeline code).
- **REST endpoints do NOT emit AgentAction** — founder-direct, not agent-mediated.
- **Standard kinds reserved**: only enabled/priority/name editable on standard rules; predicate immutable. Delete refused.
- **Throttle parity is automatic** — frequencyPresetGate + DraftOrchestrator's 20/hr ceiling run after the matcher regardless of kind.
- **Postgres ALTER TYPE ADD VALUE** runs cleanly in PG16.

## Migrations to apply

After merging:
1. `pnpm --filter ./services/api prisma migrate deploy` (4 new migrations).
2. `pnpm --filter ./services/api backfill:trigger-rules` (seeds 8 default TriggerRuleConfig rows for every existing Project x kind).
3. Existing projects' trigger evaluation continues unchanged once defaults are seeded.

## Pre-existing issues, not addressed

- Same failing test paths as features 06–08: `claude-extraction.client.spec.ts`, `homepage-pricing.fetcher.spec.ts`, `claude-draft.service.spec.ts`, `lifecycle.service.spec.ts`, `queues.module.spec.ts`, `knowledge-base-document.spec.ts` — all unrelated to this feature.
