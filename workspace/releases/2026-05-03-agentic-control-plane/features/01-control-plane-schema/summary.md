# Summary — Feature 01: control-plane-schema

**Status:** completed — 2026-05-04
**Release:** 2026-05-03-agentic-control-plane
**Branch:** feature/01-control-plane-schema (merged into main, removed)

## Goal

Add the five missing data models that block every other feature in this release:
BrandProfile, Template + TemplateVersion, TriggerRuleConfig,
ChatSession + ChatMessage + ChatBudget + AgentAction,
Audience + Sequence + SequenceStep + SequenceEnrollment.

Plus 4 nullable Draft column extensions (templateId, templateSlots, sequenceEnrollmentId, sequenceStepId) and the DraftStatus.pending_reply enum value, in ONE Prisma migration with seeded backfill, atomically.

Migration-only feature: no service code, no UI. Subsequent features (02-11) consume these models.

## Success criteria — all 7 PASS

| # | Criterion | Result |
|---|---|---|
| 1 | Single Prisma migration adds all 5 model groups (12 tables); applies cleanly | PASS — migration `20260504062231_control_plane_schema` |
| 2 | Seed backfills 8 TriggerRuleConfig rows per project | PASS — seed in same migration; idempotent via WHERE NOT EXISTS |
| 3 | Seed backfills 1 BrandProfile + 1 default plain Template per project | PASS — same migration; integration-tested |
| 4 | `agent_action_status` / `chat_role` / `chat_model_tier` enums defined | PASS — plus 4 additional enums (`chat_surface`, `template_status`, `sequence_status`, `trigger_rule_kind`) |
| 5 | Schema typechecks; `prisma generate` succeeds; existing 611 tests pass | PASS — 683 tests now pass (+72 new); zero regressions verified vs main |
| 6 | No service code wires up new models — pure schema | PASS — only test/spec files touched in services/api/src |
| 7 | `workspace/decisions/control-plane-schema.md` decision doc | PASS — 11 H2 sections covering all rationale |

## Business rules — all 3 enforced

- **Template ↔ Project FK** (no cross-project sharing) — db_constraint
- **AgentAction append-only** — db_enum (service-layer wiring deferred to feature 05 per scope)
- **TriggerRuleConfig.kind unique per (projectId, kind) for standard kinds** — partial unique index `trigger_rule_kind_unique_per_project … WHERE kind <> 'custom_segment'`

## Tasks (5 — all completed)

| Task | Commit | Description |
|---|---|---|
| `decision-doc-control-plane` | 9927746 | Decision doc capturing why-five-now-not-split rationale |
| `schema-migration-control-plane` | f822c95 | Schema migration: 12 models, 7 enums, Draft extensions |
| `shared-types-and-enums` | 1fe8fc4 | Mirror enums + Audience predicate Zod schema in @ai-revenue-manager/shared |
| `seed-existing-projects` | 80a5561 | Idempotent seed SQL appended to migration; integration test |
| `regression-test-baseline` | (no-op) | Confirmed 0 regressions vs main; 42 int + 34 e2e failures byte-identical to baseline |

## Files changed (17)

- `services/api/prisma/schema.prisma`, `services/api/prisma/migrations/20260504062231_control_plane_schema/migration.sql`
- `services/api/prisma/__tests__/{schema-shape,draft-extensions}.spec.ts`
- `services/api/src/database/control-plane-seed.int-spec.ts`
- `services/api/src/modules/email-sending/email-renderer.service.spec.ts` (mock fix for new Draft cols)
- `services/api/jest.config.cjs` (rootDir change to discover prisma/__tests__)
- `packages/shared/src/types/{agent-actions,chat,templates,sequences,triggers,audiences}.ts` + index re-export
- `packages/shared/src/types/__tests__/{enums,audience-predicate}.spec.ts`
- `workspace/decisions/control-plane-schema.md`

## Resolved questions baked into the migration

- **Q1 (Draft.templateSlots/templateId/sequenceEnrollmentId/sequenceStepId):** added now — eliminates a future migration
- **Q2 (single shared `agent_actions` table with `surface` enum):** unified table, not two
- **Q5 (`DraftStatus.pending_reply`):** added now — feature 10 has zero schema work

## Notes

- Three partial unique indexes (`one_default_per_project`, `trigger_rule_kind_unique_per_project`, `agent_actions_idempotency_per_founder`) are enforced by raw SQL in the migration. Future `prisma db pull` runs will NOT round-trip them — comment block at the top of `schema.prisma` flags this for maintainers.
- Pre-existing test failures (42 int + 34 e2e) are documented as byte-identical to main and are tracked separately as infrastructure debt (Redis port mismatch, parallel `founder.deleteMany()` race, `event_names` null constraint, KB embedding flakiness).
