# Plan — Feature 01: control-plane-schema

Generated: 2026-05-04 by YOLO plan agent (opus). Source-of-truth is the structured YAML at the end of this document — Phase 3 parses `tasks:` from there.

## Strategy

Migration-only feature. One Prisma migration file holds the schema DDL **and** the seed inserts (per `intent_qa` Q1: foreign keys cross between groups, atomic transactional apply is required). Five atomic tasks:

| # | Task | Files | Depends on | Parallel-safe with |
|---|---|---|---|---|
| 1 | `schema-migration-control-plane` | `services/api/prisma/schema.prisma`, `services/api/prisma/migrations/<ts>_control_plane_schema/migration.sql` | — | task 5 |
| 2 | `shared-types-and-enums` | `packages/shared/src/types/{agent-actions,chat,templates,sequences,triggers,audiences}.ts`, `packages/shared/src/index.ts` | task 1 | task 3 |
| 3 | `seed-existing-projects` | same migration file as task 1 (raw SQL appended) | task 1 | task 2 |
| 4 | `regression-test-baseline` | potential fixture/test patches under `services/api/test/` and `services/api/src/modules/**/*spec.ts` | tasks 1, 2, 3 | — (aggregator) |
| 5 | `decision-doc-control-plane` | `workspace/decisions/control-plane-schema.md` | — | task 1 |

DAG:
```
schema-migration-control-plane (task 1)──┬── shared-types-and-enums (task 2) ──┐
                                          ├── seed-existing-projects (task 3) ──┼── regression-test-baseline (task 4)
                                          │                                     │
                                          └─────────────────────────────────────┘

decision-doc-control-plane (task 5) — no deps, can run in parallel with everything
```

## Key design decisions (resolved during planning)

- **One migration, not five.** FK chain crosses groups (`TriggerRuleConfig.templateId`, `Sequence.audienceId`, `SequenceStep.templateId`, `SequenceEnrollment.trackedUserId`). Splitting risks dangling FKs mid-release.
- **Schema + seed in same migration file.** Raw SQL appended to the auto-generated DDL. Whole file runs in one Postgres transaction → atomic apply, idempotent re-runs via `WHERE NOT EXISTS`.
- **Single `agent_actions` table** with `surface ENUM('in_app_chat','mcp_stdio')` (resolved Q2) — not two tables. `apiKeyId` and `ipAddress` nullable; populated when `surface='mcp_stdio'`.
- **`Draft.templateId / templateSlots / sequenceEnrollmentId / sequenceStepId`** added in this feature as nullable columns (resolved Q1) — eliminates a future migration. Backward compat is automatic (NULL columns).
- **`DraftStatus.pending_reply`** added in this feature (resolved Q5) — feature 10 (reply copilot) needs a status excluded from autopilot. Bundling here means feature 10 has zero schema work.
- **`ChatBudget` keyed on `founderId UNIQUE`** — single wallet across in-app + MCP surfaces. Founders cannot double effective spend by switching surfaces.
- **Three partial unique indexes** added via raw SQL inside the same migration (Prisma's `@@unique` cannot express `WHERE`):
  - `one_default_per_project` on `templates(project_id) WHERE is_default = true`
  - `trigger_rule_kind_unique_per_project` on `trigger_rule_configs(project_id, kind) WHERE kind <> 'custom_segment'`
  - `agent_actions_idempotency_per_founder` on `agent_actions(founder_id, idempotency_key) WHERE idempotency_key IS NOT NULL`

## Coverage

Every gap in the release research that targets feature 01 maps to a task. Gaps targeting features 02–11 are explicitly out-of-scope (listed in `risks[]` for traceability). Every success criterion in `feature.yaml` is covered. Both `intent_qa` Q&A entries inform `schema-migration-control-plane` and `seed-existing-projects` task design (cited in `assumptions[]`).

## Risks (excerpt — full list in YAML below)

- `ALTER TYPE ... ADD VALUE` for `DraftStatus.pending_reply` requires Postgres ≥12 (we run 16, OK).
- Partial unique indexes are raw SQL — `prisma db pull` will not round-trip them. Documented at top of `schema.prisma` so future maintainers preserve them.
- `ChatBudget.monthlyCapMicroUsd` default is set to `50000` ($0.05 free-tier ceiling). Per-founder paid override happens at feature 03 (chat MVP) wire-up time.

## Verification commands

- Lint: `pnpm lint`, `pnpm check-types`
- Tests: `pnpm --filter ./services/api test`
- Plus integration suite: `pnpm --filter ./services/api test:int` (run by `regression-test-baseline`)

---

```yaml
# plan output
tasks:
  - id: schema-migration-control-plane
    title: "Prisma schema migration: 12 new models + Draft extensions + 3 enums + DraftStatus value"
    description: |
      Create a single Prisma migration that adds all five model groups plus the Draft column
      additions and DraftStatus enum value, in one atomic SQL file. This is the only schema
      DDL change in the feature.

      Files to modify:
        - services/api/prisma/schema.prisma — append 12 new models, 3 new enums, extend Draft +
          DraftStatus + Project + Founder + ApiKey relations.
        - services/api/prisma/migrations/<timestamp>_control_plane_schema/migration.sql —
          generated by `pnpm --filter ./services/api prisma migrate dev --create-only --name
          control_plane_schema`, then HAND-EDITED to add the partial unique index on Template
          (Prisma's @@unique cannot express WHERE clauses).

      New enums (snake_case, mapped via @@map):
        - agent_action_status: pending | confirmed | executed | failed | rolled_back
        - chat_role: user | assistant | tool_call | tool_result | system
        - chat_model_tier: haiku | sonnet | opus
        - (extension) DraftStatus: append `pending_reply` value (1 line); existing values stay
        - (extension) ChatSurface: in_app_chat | mcp_stdio (used by ChatSession + AgentAction)
        - (extension) SequenceStatus: draft | active | paused | archived
        - (extension) TemplateStatus: draft | active | archived
        - (extension) TriggerRuleKind: 8 existing TriggerRule values + custom_segment
          (parallel enum, NOT replacing the existing TriggerRule enum which Draft.triggerRule
          still references)

      New models (all FK relations additive on Project / Founder / TrackedUser / Draft / ApiKey):
        1. BrandProfile — { id, projectId UNIQUE, palette Json, typography Json, voiceTokens Json,
           rawSnapshot Json?, capturedFromUrl String?, capturedAt Timestamptz?, createdAt,
           updatedAt }; @@map("brand_profiles"); relation Project.brandProfile (1:1).
        2. Template — { id, projectId, name, status TemplateStatus default 'draft', isDefault
           Bool default false, brandProfileId? FK BrandProfile, brandSnapshot Json (tokens at
           promote-time), slotDefaults Json, mjmlSkeleton Text, createdAt, updatedAt };
           @@map("templates"); index [projectId, status]; partial unique index
           one_default_per_project ON templates(project_id) WHERE is_default=true (raw SQL).
        3. TemplateVersion — { id, templateId, version Int, snapshot Json, createdById? FK
           Founder, createdAt }; @@map("template_versions"); @@unique [templateId, version];
           append-only.
        4. TriggerRuleConfig — { id, projectId, kind TriggerRuleKind, enabled Bool default true,
           priority Int, predicateJson Json @default("{}"::jsonb), templateId? FK Template,
           audienceId? FK Audience, createdAt, updatedAt }; @@map("trigger_rule_configs");
           @@unique [projectId, kind] WHERE kind != 'custom_segment' (partial unique — raw SQL
           in migration; column-level @@unique relaxed for custom_segment via partial index).
        5. ChatSession — { id, founderId, projectId?, surface ChatSurface default 'in_app_chat',
           title String?, summarySoFar Text?, summaryUpToMsgId String?, totalInputTokens Int
           default 0, totalOutputTokens Int default 0, totalCacheReadTokens Int default 0,
           totalCacheWriteTokens Int default 0, totalCostMicroUsd BigInt default 0, createdAt,
           updatedAt, lastActiveAt }; @@map("chat_sessions"); index [founderId, lastActiveAt
           desc].
        6. ChatMessage — { id, sessionId FK ChatSession, role chat_role, content Json (Anthropic
           content-block array verbatim), pageContext Json?, modelTier chat_model_tier?,
           toolUseId String?, inputTokens Int?, outputTokens Int?, cacheReadTokens Int?,
           cacheWriteTokens Int?, costMicroUsd BigInt?, createdAt }; @@map("chat_messages");
           index [sessionId, createdAt].
        7. ChatBudget — { id, founderId UNIQUE, monthlyCapMicroUsd BigInt default 50000
           (= $0.05 free-tier ceiling — paid upgrade sets per-row), spentMicroUsd BigInt
           default 0, yearMonth String (e.g. '2026-05'), messagesToday Int default 0,
           messagesDayKey String (YYYY-MM-DD), createdAt, updatedAt }; @@map("chat_budgets");
           UNIQUE on founderId — single wallet across in_app + mcp surfaces.
        8. AgentAction — { id, founderId, projectId?, sessionId? FK ChatSession, messageId? FK
           ChatMessage, surface ChatSurface, apiKeyId? FK ApiKey (set when surface=mcp_stdio),
           ipAddress String?, toolName String, toolUseId String?, status agent_action_status
           default 'pending', requiresApproval Bool default false, idempotencyKey String?,
           argsJson Json, beforeState Json?, afterState Json?, errorMessage String?, costMicroUsd
           BigInt?, createdAt }; @@map("agent_actions"); indexes [projectId, createdAt desc],
           [founderId, createdAt desc], [status, requiresApproval], unique nullable on
           [founderId, idempotencyKey] WHERE idempotencyKey IS NOT NULL (raw SQL partial).
        9. Audience — { id, projectId, name, predicateJson Json, cachedCount Int?, cachedAt
           Timestamptz?, createdAt, updatedAt }; @@map("audiences"); @@unique [projectId, name].
        10. Sequence — { id, projectId, name, status SequenceStatus default 'draft', audienceId?
            FK Audience, triggerRuleConfigId? FK TriggerRuleConfig, exitOnReply Bool default
            true, goalKeyActionId String?, createdAt, updatedAt }; @@map("sequences");
            @@unique [projectId, name].
        11. SequenceStep — { id, sequenceId FK Sequence, position Int, variantKey String
            default 'A', templateId? FK Template, delayHours Int, exitCondition Json?,
            createdAt, updatedAt }; @@map("sequence_steps"); @@unique [sequenceId, position,
            variantKey].
        12. SequenceEnrollment — { id, sequenceId FK Sequence, trackedUserId FK TrackedUser,
            currentStep Int default 0, nextSendAt Timestamptz?, enrolledAt, exitedAt
            Timestamptz?, exitReason String?, createdAt, updatedAt };
            @@map("sequence_enrollments"); @@unique [sequenceId, trackedUserId];
            index [nextSendAt, exitedAt] for sequence-stepper cron (feature 11).

      Draft model extensions (per resolved_questions Q1 + Q5):
        - Draft.templateId String? @db.Uuid + relation @relation(fields: [templateId],
          references: [id], onDelete: SetNull)
        - Draft.templateSlots Json? @db.JsonB
        - Draft.sequenceEnrollmentId String? @db.Uuid + relation
        - Draft.sequenceStepId String? @db.Uuid + relation
        - DraftStatus enum: append `pending_reply` value at the end (do NOT reorder existing
          values — Postgres enum ordering is stable; Prisma migration emits ALTER TYPE ... ADD
          VALUE).

      Project relation list grows: brandProfile (1:1), templates, triggerRuleConfigs,
      audiences, sequences, agentActions, chatSessions.
      Founder relation list grows: chatSessions, chatBudget (1:1), agentActions,
      templateVersions (createdById).
      TrackedUser relation list grows: sequenceEnrollments.
      ApiKey relation list grows: agentActions.

      Hand-written SQL appended to the generated migration:
        CREATE UNIQUE INDEX one_default_per_project ON templates (project_id) WHERE is_default
          = true;
        CREATE UNIQUE INDEX trigger_rule_kind_unique_per_project ON trigger_rule_configs
          (project_id, kind) WHERE kind <> 'custom_segment';
        CREATE UNIQUE INDEX agent_actions_idempotency_per_founder ON agent_actions (founder_id,
          idempotency_key) WHERE idempotency_key IS NOT NULL;

      Verification approach:
        - `pnpm --filter ./services/api prisma format` produces no diff.
        - `pnpm --filter ./services/api prisma migrate dev --name control_plane_schema` applies
          cleanly to a fresh local Postgres.
        - `pnpm --filter ./services/api prisma generate` succeeds.
        - `pnpm check-types` passes (the @prisma/client types regenerate to include the new
          models/enums).
        - `pnpm lint` passes on the modified schema.prisma (Prisma formatter is the lint).
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/<timestamp>_control_plane_schema/migration.sql
    depends_on: []
    verification: |
      - `pnpm --filter ./services/api prisma format` reports no changes.
      - `pnpm --filter ./services/api prisma migrate reset --force` then `prisma migrate dev`
        applies the new migration cleanly with no SQL errors.
      - `pnpm --filter ./services/api prisma generate` produces a client with `BrandProfile`,
        `Template`, `TemplateVersion`, `TriggerRuleConfig`, `ChatSession`, `ChatMessage`,
        `ChatBudget`, `AgentAction`, `Audience`, `Sequence`, `SequenceStep`,
        `SequenceEnrollment` exported and `DraftStatus.pending_reply` available.
      - `pnpm check-types` passes (new client types compile).
      - `pnpm lint` passes.
      - Prisma Studio (`pnpm --filter ./services/api prisma studio`) lists 12 new tables with
        the columns above.
      - `psql ... -c "\d+ templates"` shows the partial unique index `one_default_per_project`.
      - `psql ... -c "\d+ trigger_rule_configs"` shows
        `trigger_rule_kind_unique_per_project`.
      - `psql ... -c "\d+ agent_actions"` shows `agent_actions_idempotency_per_founder`.
      - `psql ... -c "\dT+ draft_status"` lists `pending_reply`.
    test_spec: |
      - services/api/prisma/__tests__/schema-shape.spec.ts (new): parses schema.prisma as text
        and asserts every NEW model name and enum value listed in the description is present
        (regex assertions against the schema source — no DB hit, fast). This guards the
        migration against accidental rename/drop in subsequent edits without needing a full
        DB roundtrip in CI.
      - services/api/prisma/__tests__/draft-extensions.spec.ts (new): asserts the four new
        Draft columns (templateId, templateSlots, sequenceEnrollmentId, sequenceStepId) are
        present and nullable, and that DraftStatus enum lists `pending_reply`.
      - Both tests live alongside Prisma artefacts and are picked up by the existing Jest
        config glob `**/*.spec.ts`.
    intake_ref: "01-feature-yaml"
    constraints:
      - "Every Template belongs to exactly one Project. Cross-project sharing not supported."
      - "TriggerRuleConfig.kind is unique per (projectId, kind) for the 8 standard kinds; custom rules use kind=custom_segment and are not constrained."
      - "AgentAction is append-only — the schema permits only status transitions on existing rows; rollback inserts a NEW row."

  - id: shared-types-and-enums
    title: "Mirror new enums and predicate/JSON shapes in @ai-revenue-manager/shared"
    description: |
      Existing pattern: `packages/shared/src/index.ts` re-exports enum string-literal types so
      both backend and frontend can use them without importing from @prisma/client. This task
      adds the new enums and the JSON-shape Zod schemas needed by downstream features.

      Add (creating new files inside packages/shared/src/types/):
        - packages/shared/src/types/agent-actions.ts — exports AGENT_ACTION_STATUSES tuple +
          AgentActionStatus type + CHAT_SURFACES tuple + ChatSurface type.
        - packages/shared/src/types/chat.ts — exports CHAT_ROLES + ChatRole + CHAT_MODEL_TIERS
          + ChatModelTier.
        - packages/shared/src/types/templates.ts — exports TEMPLATE_STATUSES + TemplateStatus.
        - packages/shared/src/types/sequences.ts — exports SEQUENCE_STATUSES + SequenceStatus.
        - packages/shared/src/types/triggers.ts — exports TRIGGER_RULE_KINDS (9 values incl.
          custom_segment) + TriggerRuleKind. Existing TriggerRule type stays untouched.
        - packages/shared/src/types/audiences.ts — exports AudiencePredicateOpSchema (Zod
          enum), AudiencePredicateClauseSchema, AudiencePredicateSchema (with .refine that at
          least one clause exists), and the inferred AudiencePredicate type.
        - Update packages/shared/src/index.ts to re-export all six new modules. Do NOT touch
          existing exports (Founder, Project, ApiKey types, env schema).

      Why this is parallel-safe with task-3 (seed): seed task only edits inside
      services/api/prisma/migrations/, this one only edits packages/shared/src/. Zero file
      overlap.
    files:
      - packages/shared/src/types/agent-actions.ts
      - packages/shared/src/types/chat.ts
      - packages/shared/src/types/templates.ts
      - packages/shared/src/types/sequences.ts
      - packages/shared/src/types/triggers.ts
      - packages/shared/src/types/audiences.ts
      - packages/shared/src/index.ts
    depends_on:
      - schema-migration-control-plane
    verification: |
      - `pnpm --filter @ai-revenue-manager/shared check-types` passes.
      - `pnpm lint` passes (no unused-export warnings — every const is exported from index.ts).
      - `pnpm --filter @ai-revenue-manager/shared test` passes including the new spec files.
      - `pnpm --filter ./services/api check-types` still passes — the new types do NOT
        collide with any existing export.
    test_spec: |
      - packages/shared/src/types/__tests__/enums.spec.ts (new): asserts each enum's tuple
        length and exact ordered values match the Prisma migration — lock-step with task-1.
        E.g. `expect(AGENT_ACTION_STATUSES).toEqual(['pending','confirmed','executed',
        'failed','rolled_back'])`. This catches drift between Prisma source-of-truth and
        TS mirror at PR review time.
      - packages/shared/src/types/__tests__/audience-predicate.spec.ts (new): validates the
        Zod schema accepts a representative `{all: [{field:'lifecycleStage', op:'eq',
        value:'trial'}]}`, rejects an empty `{}`, rejects an unknown op, rejects a missing
        field. Three positive + three negative cases.
    intake_ref: "01-feature-yaml + cross-cutting from chatbot-architecture-plan §6"
    constraints:
      - "TriggerRuleKind contains all 8 existing TriggerRule values plus `custom_segment`. The existing TriggerRule enum stays untouched (Draft.triggerRule depends on it)."

  - id: seed-existing-projects
    title: "Seed migration backfilling BrandProfile, default Template, and 8 TriggerRuleConfig per existing project"
    description: |
      Per intent_qa Q1, the seed lives as raw SQL appended to the SAME migration file
      (`<timestamp>_control_plane_schema/migration.sql`) so the schema migration + seed ship
      as one atomic deploy. Splitting into a second timestamped migration risks half-applied
      state if the seed fails on a single project. The whole migration file runs inside one
      Postgres transaction (Prisma's default) — INSERTs roll back on any failure.

      For every existing row in `projects` (including paused ones — they need defaults too in
      case they reactivate), insert:

        1. One `brand_profiles` row with default palette (#3B82F6 accent, white bg,
           #111827 text), system-ui typography, professional tone with empty samples.
           Guarded by WHERE NOT EXISTS on (project_id).

        2. One `templates` row per project (the default 'plain' template), is_default=true,
           brand_profile_id linked to step 1 row, minimal MJML skeleton:
           '<mjml><mj-body><mj-section><mj-column><mj-text>{{body}}</mj-text></mj-column></mj-section></mj-body></mjml>'.
           Guarded by WHERE NOT EXISTS on (project_id, is_default=true).

        3. Eight `trigger_rule_configs` rows per project, in priority order matching
           services/api/src/modules/ai-engine/trigger-engine/rules/index.ts:48-57 — kinds:
           welcome, onboarding_stall, activation_nudge, feature_highlight, trial_expiring,
           at_risk_winback, upsell_ready, churned_reactivation. enabled=true, priority=1..8,
           predicate_json='{}'::jsonb, template_id=NULL, audience_id=NULL.
           Guarded by WHERE NOT EXISTS on (project_id, kind).

      The WHERE NOT EXISTS guards every INSERT so a re-run (e.g. after a partial-failure
      revert + reapply) is idempotent.

      Predicate JSON intentionally empty for now — feature 09 wires the predicate compiler
      and may backfill defaults at that point (e.g. {stallHours: 48} for onboarding_stall).
    files:
      - services/api/prisma/migrations/<timestamp>_control_plane_schema/migration.sql
    depends_on:
      - schema-migration-control-plane
    verification: |
      - `pnpm --filter ./services/api prisma migrate reset --force` recreates the DB AND runs
        the seed in the same migration without error.
      - `psql ... -c "SELECT count(*) FROM brand_profiles;"` equals the project count from
        before reset.
      - `psql ... -c "SELECT count(*) FROM templates WHERE is_default = true;"` equals the
        project count.
      - `psql ... -c "SELECT count(*) FROM trigger_rule_configs;"` equals project_count * 8.
      - `psql ... -c "SELECT DISTINCT kind FROM trigger_rule_configs ORDER BY kind;"` returns
        all 8 standard kinds, no `custom_segment`.
      - Re-running the SQL block manually (idempotency check) inserts ZERO additional rows.
    test_spec: |
      - services/api/test/integration/control-plane-seed.int-spec.ts (new, jest-int.config.cjs
        suite — uses real Postgres): drops + recreates the DB via
        `pnpm prisma migrate reset --force`, then asserts:
          (a) row counts above for one synthetic project inserted before reset;
          (b) the default Template's brand_profile_id matches the project's brand_profile.id;
          (c) the 8 trigger_rule_configs are ordered by `priority` ASC and match the rule
              names from rules/index.ts:48-57 in lock-step;
          (d) re-running the raw INSERT statements via prisma.$executeRaw does NOT create
              duplicates (idempotency assertion).
    intake_ref: "01-feature-yaml success_criteria 2 + 3"
    constraints:
      - "TriggerRuleConfig.kind unique per (projectId, kind) for standard kinds — enforced by partial unique index from task-1; the seed must respect it (it does, via WHERE NOT EXISTS)."
      - "Every Template belongs to exactly one Project — the seed creates exactly one default Template per project."

  - id: regression-test-baseline
    title: "Verify the existing 611 API tests pass against the new schema; sweep fixtures for required-relation breaks"
    description: |
      Per success criterion 5, no existing test may regress. This is a sweep + fix task.

      Step 1: Run the full backend suite —
        - `pnpm --filter ./services/api test` (Jest unit, *.spec.ts)
        - `pnpm --filter ./services/api test:int` (integration, *.int-spec.ts)
        - `pnpm --filter ./services/api test:e2e` (e2e, *.e2e-spec.ts)

      Step 2: Classify failures —
        (a) Prisma client type breakage from the four new optional Draft columns. Fix:
            explicit Prisma.DraftCreateInput typing in fixture factories.
        (b) Project.brandProfile 1:1 — verify factories don't require brand_profile_id on
            Project insert (they shouldn't; FK lives on the BrandProfile side).
        (c) Tests that introspect table list / count tables (unlikely — verify via Grep).

      Step 3: Apply minimal patches. NO business logic — feature is migration-only.
        If a test seems to require module wiring, FAIL the task and bounce to the orchestrator.

      Step 4: Confirm `pnpm lint` and `pnpm check-types` are green across the full monorepo.

      Anticipated risk areas:
        - Trigger-rule integration tests (services/api/src/modules/ai-engine/trigger-engine/
          *.int-spec.ts) seed projects directly — ensure they don't assert
          trigger_rule_configs is empty.
    files:
      - services/api/test/fixtures/*.ts
      - services/api/src/modules/**/*.spec.ts
      - services/api/src/modules/**/*.int-spec.ts
    depends_on:
      - schema-migration-control-plane
      - shared-types-and-enums
      - seed-existing-projects
    verification: |
      - `pnpm --filter ./services/api test` exits 0; reported test count is >= 611.
      - `pnpm --filter ./services/api test:int` exits 0.
      - `pnpm --filter ./services/api test:e2e` exits 0.
      - `pnpm lint` exits 0.
      - `pnpm check-types` exits 0 across all packages (turbo).
      - `git diff` shows zero modifications in source files outside test/ and prisma/.
    test_spec: |
      No NEW tests added by this task itself — it is a verification-and-patch task. The
      "test_spec" here is the 611-test pass requirement: the existing suite IS this task's
      test plan. Document any fixture or test patches with a one-line comment. If a NEW
      regression test is written to lock a specific fragile pattern, place it at
      services/api/test/fixtures/__tests__/control-plane-schema-compat.spec.ts.
    intake_ref: "01-feature-yaml success_criteria 5 + 6"
    constraints:
      - "No service code added — pure schema. If a regression seems to require module wiring, FAIL the task and bounce to the orchestrator."

  - id: decision-doc-control-plane
    title: "Write workspace/decisions/control-plane-schema.md decision record"
    description: |
      Per success criterion 7. Capture the why-five-now-not-split rationale so future
      maintainers don't re-litigate it. Pure documentation; no code, no schema.

      Required sections (follow existing decision-doc style; if the directory is empty, this
      feature establishes the format):

        # Control-plane schema (release 2026-05-03-agentic-control-plane, feature 01)

        ## Status
        Accepted — 2026-05-03

        ## Context
        Five deep-review reports independently surfaced the same set of missing primitives.
        Without them, every downstream feature ships its own fragmentary migration → schema
        drift, FK chain breakages, rework. (Cite the five report paths from
        ~/.claude/reports/2026-05-03-*.md.)

        ## Decision
        Ship all five model groups + four optional Draft columns + DraftStatus.pending_reply
        in ONE Prisma migration with seeded backfill, atomically.

        ## Why one migration not five
        FK chains cross between groups. Splitting forces ordering across PRs and risks
        dangling FKs mid-release. Single migration is atomic per Postgres transaction.

        ## Why one shared agent_actions table (resolved Q2)
        In-app chat and MCP both write near-identical audit rows. surface ENUM
        ('in_app_chat','mcp_stdio') keeps the Claude activity UI a single query.

        ## Why ChatBudget keys on (founderId) only
        MCP and in-app draw from one wallet; founders cannot double effective spend.

        ## Why Draft.templateSlots/sequenceEnrollmentId/sequenceStepId/templateId now
        (resolved Q1)
        Nullable additions on existing table; ~10 LOC; eliminates a future migration.

        ## Why DraftStatus.pending_reply now (resolved Q5)
        Feature 10 needs a status excluded from autopilot; bundling here means feature 10
        has zero schema work.

        ## Why empty predicateJson on seeded TriggerRuleConfig
        Feature 09 wires the predicate compiler and decides per-kind defaults. Pre-populating
        here would create a false source-of-truth.

        ## Consequences
        - Downstream features inherit a clean substrate with zero schema work for canonical
          entities.
        - 12 new tables sit empty (except seeded rows) until features 02-11 land.
        - Future schema additions to these models will require their own migrations.
    files:
      - workspace/decisions/control-plane-schema.md
    depends_on: []
    verification: |
      - File exists at the path above with all 9 sections from the description.
      - Cross-references the five deep-review report paths and resolved_questions Q1, Q2, Q5.
    intake_ref: "01-feature-yaml success_criteria 7"

execution_order:
  - schema-migration-control-plane
  - decision-doc-control-plane
  - shared-types-and-enums
  - seed-existing-projects
  - regression-test-baseline

risks:
  - "ALTER TYPE ... ADD VALUE for DraftStatus.pending_reply runs OUTSIDE a transaction in some Postgres versions (specifically <12). Postgres 16 supports it inside a transaction. Confirm prod target is Postgres 16."
  - "The partial unique index `one_default_per_project` on templates is enforced by raw SQL. Future `prisma db pull` runs will NOT round-trip this — comment block at top of schema.prisma to flag this for maintainers."
  - "ChatBudget.monthlyCapMicroUsd default chosen as 50000 ($0.05 free-tier ceiling). Per-row override happens at feature 03 (chat MVP) wire-up time."
  - "Feature 11 will need an Audience.predicateJson Zod compiler that injects projectId as the AND root (security boundary). Task-2 ships only the SHAPE Zod schema, NOT the compiler — gap tracked here so feature 11 doesn't ship a buggy compiler."
  - "Test coverage threshold: 4 of 5 tasks have a test_spec. Decision doc (task-5) is documentation-only and excluded from the denominator. Coverage = 4/4 = 1.00."
  - "GAPS NOT COVERED IN THIS FEATURE (deferred to other features by design):"
  - "  - Gap 'MCP api_keys extension (feature 04)' — owned by feature 04."
  - "  - Gap 'SSE transport in NestJS + EventSource consumer (feature 03)' — owned by feature 03."
  - "  - Gap 'Cmd+K + slide-over chat panel (feature 03)' — owned by feature 03."
  - "  - Gap 'Brand-capture pipeline (feature 06)' — owned by feature 06. Schema (BrandProfile) IS shipped here."
  - "  - Gap 'MJML compile + render (feature 07)' — owned by feature 07. Schema (Template + TemplateVersion) IS shipped here."
  - "  - Gap 'Reply intent classification beyond tone (feature 10)' — owned by feature 10. DraftStatus.pending_reply IS shipped here."
  - "  - Gap 'Sequence stepper cron (feature 11)' — owned by feature 11. Schema (Sequence + SequenceStep + SequenceEnrollment with nextSendAt index) IS shipped here."
  - "  - Gap 'ConversionAttribution' — research explicitly defers to a later release."
  - "  - Gap 'Idempotency key on every MCP write tool' — AgentAction.idempotencyKey COLUMN + partial unique index ARE shipped here; per-tool plumbing belongs to feature 04."

assumptions:
  - "Per intent_qa Q1: schema migration + seed backfill ship as ONE Prisma migration file (raw SQL at the bottom of the auto-generated SQL)."
  - "Per resolved_questions Q1: Draft.templateSlots, Draft.templateId, Draft.sequenceEnrollmentId, Draft.sequenceStepId all added as nullable columns; backward compatibility automatic."
  - "Per resolved_questions Q2: a single shared `agent_actions` table with `surface` enum is used; no separate `mcp_audit_log` table."
  - "Per resolved_questions Q5: DraftStatus enum gains the `pending_reply` value via ALTER TYPE in this migration."
  - "ChatBudget keyed on founderId UNIQUE only (one wallet across in_app + mcp surfaces)."
  - "TriggerRuleConfig uses a NEW `trigger_rule_kind` Postgres enum that mirrors the existing `trigger_rule` enum + `custom_segment`. The existing `trigger_rule` enum stays in place because Draft.triggerRule still references it."
  - "Existing tests at the time of plan creation: 611 (per success_criteria 5). The regression task asserts >= 611, NOT exactly 611 — adding the two small schema-shape tests in task-1 raises the count by 2."
  - "Workspace/decisions/ is the canonical location for decision docs. If no prior decision docs exist, this feature establishes the directory and the format."
  - "Seed INSERT statements are idempotent on production deploy (WHERE NOT EXISTS guards)."
  - "MJML skeleton in seed Template is the simplest possible single-block document. Feature 07 will replace it with proper skeletons; the seed value just needs to compile to valid HTML."

coverage:
  - requirement_id: "Gap: BrandProfile, Template, TemplateVersion (feature 01)"
    text: "All three models are net-new. Template needs partial unique index. Backfill default plain template + default BrandProfile per existing project."
    covered_by: [schema-migration-control-plane, seed-existing-projects]
  - requirement_id: "Gap: TriggerRuleConfig (feature 01 + 09)"
    text: "TriggerRuleConfig table absent; seed 8 rows per project keyed on `kind` mirroring TriggerRule enum + custom_segment."
    covered_by: [schema-migration-control-plane, seed-existing-projects]
  - requirement_id: "Gap: ChatSession + ChatMessage + ChatBudget + AgentAction (feature 01 + 03)"
    text: "Four new tables. surface enum. ChatBudget on founderId only. AgentAction idempotencyKey + beforeState/afterState."
    covered_by: [schema-migration-control-plane]
  - requirement_id: "Gap: Audience + Sequence + SequenceStep + SequenceEnrollment (feature 01 + 11)"
    text: "Audience.predicateJson DSL Zod schema. SequenceStep partial-unique on (sequenceId, position, variantKey). SequenceEnrollment.nextSendAt indexed for cron."
    covered_by: [schema-migration-control-plane, shared-types-and-enums]
  - requirement_id: "Gap: Draft.templateId + Draft.templateSlots + Draft.sequenceEnrollmentId (feature 01 schema additions to Draft)"
    text: "Add nullable templateId, templateSlots, sequenceEnrollmentId, sequenceStepId — all nullable for backward compat."
    covered_by: [schema-migration-control-plane]
  - requirement_id: "Gap (cross-cutting from research §11): DraftStatus.pending_reply for feature 10"
    text: "Add `pending_reply` enum value in this feature so feature 10 doesn't need a follow-on migration."
    covered_by: [schema-migration-control-plane]
  - requirement_id: "success_criteria 1 (single Prisma migration)"
    text: "Migration applies cleanly; Prisma Studio reflects new tables."
    covered_by: [schema-migration-control-plane]
  - requirement_id: "success_criteria 2 (seed TriggerRuleConfig)"
    text: "8 rows per project, enabled=true, predicateJson empty."
    covered_by: [seed-existing-projects]
  - requirement_id: "success_criteria 3 (seed BrandProfile + Template)"
    text: "1 BrandProfile + 1 default plain Template per existing project."
    covered_by: [seed-existing-projects]
  - requirement_id: "success_criteria 4 (enums)"
    text: "agent_action_status, chat_role, chat_model_tier enums defined."
    covered_by: [schema-migration-control-plane, shared-types-and-enums]
  - requirement_id: "success_criteria 5 (no test regression)"
    text: "Existing 611 API tests pass."
    covered_by: [regression-test-baseline]
  - requirement_id: "success_criteria 6 (no service code)"
    text: "No controller/service wiring in this feature."
    covered_by: [schema-migration-control-plane, regression-test-baseline]
  - requirement_id: "success_criteria 7 (decision doc)"
    text: "workspace/decisions/control-plane-schema.md captures rationale."
    covered_by: [decision-doc-control-plane]
  - requirement_id: "intent_qa Q1 (one feature, not five)"
    text: "Foreign keys cross between groups; one migration is atomic."
    covered_by: [schema-migration-control-plane, decision-doc-control-plane]
  - requirement_id: "intent_qa Q2 (seed for existing projects)"
    text: "Without seeding, engine breaks when feature 09 flips to data-driven rules."
    covered_by: [seed-existing-projects, decision-doc-control-plane]
  - requirement_id: "business_rule: Template belongs to exactly one Project"
    text: "Cross-project sharing not supported."
    covered_by: [schema-migration-control-plane, seed-existing-projects]
  - requirement_id: "business_rule: AgentAction is append-only"
    text: "No UPDATE except status transitions; rollback adds a NEW row."
    covered_by: [schema-migration-control-plane]
  - requirement_id: "business_rule: TriggerRuleConfig.kind unique per (projectId, kind) for standard kinds"
    text: "Custom rules use kind=custom_segment, no uniqueness constraint."
    covered_by: [schema-migration-control-plane]

lint_commands: ["pnpm lint", "pnpm check-types"]
test_commands: ["pnpm --filter ./services/api test"]

test_coverage_pct: 1.00
```
