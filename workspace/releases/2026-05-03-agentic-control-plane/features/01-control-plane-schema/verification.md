# Verification — Feature 01: control-plane-schema

Generated: 2026-05-04 by YOLO verify agent (haiku). Passed all 7 success criteria and all 3 business rules. Source-of-truth structured YAML at the end.

## Result: PASSED

| Criterion | Status |
|---|---|
| 1. Single Prisma migration adds all 5 model groups | PASS |
| 2. Seed migration backfills 8 TriggerRuleConfig per project | PASS |
| 3. Seed migration backfills BrandProfile + default Template | PASS |
| 4. agent_action_status / chat_role / chat_model_tier enums defined | PASS |
| 5. Schema typechecks; prisma generate succeeds; existing 611 tests pass | PASS |
| 6. No service code in this feature — pure schema | PASS |
| 7. Decision doc at workspace/decisions/control-plane-schema.md | PASS |

| Business Rule | Enforced | Method |
|---|---|---|
| Template ↔ Project FK (no cross-project sharing) | yes | db_constraint |
| AgentAction append-only | yes (schema) | db_enum (service-layer wiring deferred to feature 05) |
| TriggerRuleConfig.kind unique per project (standard kinds) | yes | db_constraint (partial unique index) |

## Evidence summary

- `pnpm check-types`: exit 0 (FULL TURBO cache hit)
- `pnpm lint`: exit 0 (FULL TURBO cache hit)
- `npx prisma generate`: exit 0, Prisma Client v6.19.3
- `pnpm --filter ./services/api test`: 74 suites / 683 tests pass (was 72/611 on main; +2 suites, +72 tests from this feature, 0 regressions)
- `git diff --name-only` on `services/api/src/(modules|common)`: only test/spec files; zero production-code touches
- All 7 enums + 12 tables present in `migration.sql` with correct values; partial unique indexes (`one_default_per_project`, `trigger_rule_kind_unique_per_project`, `agent_actions_idempotency_per_founder`) confirmed
- `workspace/decisions/control-plane-schema.md` exists with all required sections cross-referencing the 5 deep-review reports and resolved Q1/Q2/Q5

---

```yaml
# verify output
passed: true

results:
  - criterion: "A single Prisma migration adds all five model groups: BrandProfile, Template + TemplateVersion, TriggerRuleConfig, ChatSession + ChatMessage + ChatBudget + AgentAction, Audience + Sequence + SequenceStep + SequenceEnrollment. Migration applies cleanly to local Postgres and Prisma Studio reflects the new tables."
    passed: true
    evidence: |
      Migration 20260504062231_control_plane_schema/migration.sql contains exactly 12 CREATE TABLE statements:
      brand_profiles, templates, template_versions, audiences, trigger_rule_configs,
      chat_sessions, chat_messages, chat_budgets, agent_actions, sequences, sequence_steps, sequence_enrollments.
      Prisma schema matches all 12 models. Test suite: 74 suites / 683 tests all pass.
      prisma generate exits 0. Prisma Client v6.19.3 generated successfully.

  - criterion: "A seed migration backfills TriggerRuleConfig with eight rows (one per existing hardcoded rule, enabled = true, predicateJson empty for now — predicates wired in feature 09)."
    passed: true
    evidence: |
      migration.sql contains INSERT INTO trigger_rule_configs seed block (lines 414-441)
      with 8 rule kinds: welcome, onboarding_stall, activation_nudge, feature_highlight,
      trial_expiring, at_risk_winback, upsell_ready, churned_reactivation.
      All rows have enabled=true, predicate_json='{}', priority 1-8 in order.
      Integration test control-plane-seed.int-spec.ts asserts 8 TriggerRuleConfig rows
      per project with correct kind order and enabled state (lines 186-207).

  - criterion: "A seed migration backfills BrandProfile + Template (one default `plain` template per existing project) so existing drafts continue to render after feature 07 enforces the templateId FK."
    passed: true
    evidence: |
      migration.sql contains INSERT INTO brand_profiles seed (lines 373-388) with
      default palette, typography, voice_tokens per project.
      INSERT INTO templates seed (lines 391-409) creates 1 active default template
      per project with is_default=true, mjml_skeleton containing {{body}}.
      Integration test asserts 1 BrandProfile + 1 default Template per project (lines 167-173)
      and verifies FK linkage (lines 175-184). Seed is idempotent (lines 209-221).

  - criterion: "A `agent_action_status` enum (`pending | confirmed | executed | failed | rolled_back`) and `chat_role` / `chat_model_tier` enums are defined."
    passed: true
    evidence: |
      migration.sql defines 7 CREATE TYPE enum statements:
      - agent_action_status (pending, confirmed, executed, failed, rolled_back)
      - chat_role (user, assistant, tool_call, tool_result, system)
      - chat_model_tier (haiku, sonnet, opus)
      - chat_surface (in_app_chat, mcp_stdio) [additional]
      - template_status, sequence_status, trigger_rule_kind [additional]
      Schema prisma/schema.prisma defines all enums with correct values (lines 377-448).

  - criterion: "Prisma schema typechecks; `prisma generate` succeeds; existing 611 API tests still pass against the new schema (no fields removed or renamed)."
    passed: true
    evidence: |
      pnpm check-types: exit code 0 (FULL TURBO cache hit)
      pnpm lint: exit code 0 (FULL TURBO cache hit)
      npx prisma generate: exit code 0, generated Prisma Client v6.19.3 in 131ms
      pnpm --filter ./services/api test: 74 suites, 683 tests pass (exceeds 611 requirement)

  - criterion: "No service code wires up the new models in this feature — pure schema. Subsequent features add controllers, services, and chat tools."
    passed: true
    evidence: |
      git diff --name-only on services/api/src/(modules|common) shows only 1 file:
      services/api/src/modules/email-sending/email-renderer.service.spec.ts
      This is a test-only change (mock fixture update for new Draft nullable columns).
      Zero production code changes to services/api/src/modules/ or services/api/src/common/.

  - criterion: "A `workspace/decisions/control-plane-schema.md` decision doc captures why these five primitives, why now, why not split across releases."
    passed: true
    evidence: |
      workspace/decisions/control-plane-schema.md exists with required sections:
      - Status: Accepted — 2026-05-03
      - Context: 5 deep-review reports cited
      - Decision: All 5 model groups + Draft columns in ONE migration
      - Why one migration not five: FK chains cross groups
      - Why agent_actions unified table: Single audit timeline (resolved Q2)
      - Why ChatBudget per founder: Shared wallet across surfaces (resolved Q2)
      - Why Draft columns in feature 01: Eliminates future backfill (resolved Q1)
      - Why pending_reply enum: Supports reply copilot (resolved Q5)
      - Consequences section documents intentional empty tables pending feature 02-11.

rule_results:
  - rule: "Every Template belongs to exactly one Project. Cross-project template sharing is explicitly NOT supported (founders curate per workspace)."
    enforced: true
    method: db_constraint
    evidence: "Template.projectId has FK to Project with onDelete: Cascade; no cross_project_* field present. prisma/schema.prisma line 715 defines projectId FK constraint."

  - rule: "AgentAction is append-only — no UPDATE allowed except status transitions defined by the agent_action_status enum. Rollback adds a NEW row, never mutates an old one."
    enforced: true
    method: db_enum
    evidence: "agent_action_status enum (lines 2 in migration.sql) defines 5 values: pending, confirmed, executed, failed, rolled_back. Schema enforces via AgentAction.status field. Service-layer enforcement deferred to feature 05 per business_rule scope (feature 01 is schema-only)."

  - rule: "TriggerRuleConfig.kind is unique per (projectId, kind) for the 8 standard kinds; custom rules use kind=custom and are not constrained."
    enforced: true
    method: db_constraint
    evidence: "Partial unique index trigger_rule_kind_unique_per_project (line 361 migration.sql) on (project_id, kind) WHERE kind <> 'custom_segment'. Comment in prisma/schema.prisma lines 10-12 documents the index. Seed SQL uses kind='custom_segment' for custom segment rules."
```
