# Plan — Feature 09: Custom trigger rules as data

Goal: Migrate 8 standard rules to TriggerRuleConfig rows (Stage A, byte-identical), then add a `custom_segment` rule kind with a constrained JSON DSL compiler + 4 chat/MCP tools + settings UI (Stage B).

```yaml
# plan output
tasks:
  - id: trigger-rules-stage-a-refactor
    title: 'Stage A: refactor 8 standard rule matchers to read predicates from TriggerRuleConfig'
    description: |
      Pure refactor — zero behavior change. Move hardcoded thresholds out of the 8 rule files
      into predicateJson on TriggerRuleConfig rows, while preserving byte-identical behavior
      for existing projects.

      Concrete steps:
      - Define typed predicate interfaces in rules/predicate-types.ts (one per kind).
      - Change matcher signature: (ctx: { projectId, predicate, prisma }) → Promise<RuleMatch[]>.
      - rules/index.ts: export STANDARD_RULE_MATCHERS: Record<TriggerRuleKind, Matcher>.
      - TriggerEvaluator.evaluateProject queries TriggerRuleConfig WHERE projectId=? ORDER BY
        priority ASC, filters enabled=true, dispatches via the registry. Skip custom_segment
        with UnsupportedRuleKindError (Stage B handles it).
      - Backfill script services/api/scripts/backfill-trigger-rule-configs.ts seeds 8 default
        rows per existing Project x kind via upsert (idempotent).
      - Hook ProjectsService.create to seed the same 8 default rows for new projects.
      - Update trigger.evaluator.spec.ts setup to use TriggerRuleConfig rows; existing
        per-rule *.rule.spec.ts get a thin adapter (no assertion changes).
    files:
      - services/api/src/modules/ai-engine/trigger-engine/rules/index.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/predicate-types.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/welcome.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/stuck-onboarding.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/activation-nudge.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/conversion-push.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/trial-urgency.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/re-engagement.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/payment-failed.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/win-back.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/trigger.evaluator.ts
      - services/api/src/modules/ai-engine/trigger-engine/trigger.evaluator.spec.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/welcome.rule.spec.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/stuck-onboarding.rule.spec.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/activation-nudge.rule.spec.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/conversion-push.rule.spec.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/trial-urgency.rule.spec.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/re-engagement.rule.spec.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/payment-failed.rule.spec.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/win-back.rule.spec.ts
      - services/api/src/modules/projects/projects.service.ts
      - services/api/scripts/backfill-trigger-rule-configs.cjs
    depends_on: []
    verification: |
      Existing trigger-engine specs pass without assertion changes; only setup blocks change.
      Full services/api test suite green. Backfill is idempotent: re-running yields 0 new rows.
      New project gets 8 enabled TriggerRuleConfig rows.
    test_spec: |
      trigger.evaluator.refactor-parity.spec.ts:
        - Two projects with identical TrackedUser fixtures.
        - P1 with all 8 default rows → snapshot of survivors.
        - P2 with welcome disabled → survivors omit welcome.
      backfill-trigger-rule-configs.spec.ts:
        - Idempotent (run twice → same row count).
        - Preserves existing predicateJson edits via upsert.
    intake_ref: 'research §5; intent_qa Q2 (preserve 8 existing rules)'
    constraints:
      - 'Existing test suite passes without assertion edits.'
      - '8 standard kinds reserved per project, cannot be deleted (BR-1).'
      - 'TriggerEvaluator external contract unchanged; DraftOrchestrator unaffected.'
    integration: 'Reads existing TriggerRuleConfig (feature 01); reuses PrismaService, evaluator, gates.'

  - id: dsl-compiler-and-dryrun
    title: 'Stage B core: DSL compiler + indexed predicate guards + dryRunCount service'
    description: |
      New module services/api/src/modules/trigger-rules/.
      - dsl/dsl-types.ts: Zod schemas. PredicateDsl is z.object({...}).strict(). 6 fields
        + manuallyDisabled. Each field has a fixed allowlist of operators
        (lifecycleStage:{in|eq}, planInterval:{in|eq}, lastEventAt:{olderThanDays|newerThanDays},
        planMrr:{gt|gte|lt|lte|eq}, traits:{eq|in scalar}, hasKeyAction:{gte|lt|eq},
        manuallyDisabled:{eq}). Unknown fields/operators → Zod throws.
      - dsl/compile-predicate.ts: compilePredicate(dsl) → { where, indexedFields, warnings }.
        ALWAYS injects standard guards: manuallyDisabled=false, negativelyRepliedAt=null.
        If no indexedField referenced → throws NeedsIndexWarning.
      - dry-run-count.service.ts: dryRunCount(projectId, dsl) → {audienceSize, more, took_ms}.
        prisma.trackedUser.count({where, take: 1001}); >1000 → audienceSize=1000, more=true.
        Promise.race against 500ms reject; on timeout returns audienceSize=-1.
      - Migration: composite indexes on tracked_users for (projectId, lifecycleStage),
        (projectId, planInterval), (projectId, planMrr). Add nullable cache columns
        (audienceSize, lastDryRunAt, lastDryRunCount) to TriggerRuleConfig.
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/<TS>_add_trigger_rule_audience_indexes/migration.sql
      - services/api/src/modules/trigger-rules/trigger-rules.module.ts
      - services/api/src/modules/trigger-rules/dsl/dsl-types.ts
      - services/api/src/modules/trigger-rules/dsl/compile-predicate.ts
      - services/api/src/modules/trigger-rules/dsl/compile-predicate.spec.ts
      - services/api/src/modules/trigger-rules/dry-run-count.service.ts
      - services/api/src/modules/trigger-rules/dry-run-count.spec.ts
      - services/api/src/modules/ai-engine/ai-engine.module.ts
      - services/api/src/app.module.ts
    depends_on: [trigger-rules-stage-a-refactor]
    verification: |
      check-types + lint clean. dryRunCount benchmark <500ms for 10k users. Compiler hard-errors
      on un-indexed-only predicates. Standard guards present in every compiled where.
    test_spec: |
      compile-predicate.spec.ts:
        - Each allowlisted field/operator → expected Prisma where.
        - traits-only predicate → throws NeedsIndexWarning.
        - Unknown field → Zod parse error.
        - Standard guards (manuallyDisabled=false, negativelyRepliedAt=null) always present.
      dry-run-count.spec.ts:
        - 10k user fixture, lifecycleStage=trial → correct count <500ms.
        - >1000 matches → audienceSize=1000, more=true.
        - 600ms-mock prisma → audienceSize=-1, took_ms=500.
    intake_ref: 'intent_qa Q1 (DSL not free SQL); BR-3'
    constraints:
      - 'DSL is closed allowlist; unknown fields/operators throw at parse time (BR-3).'
      - 'Compiler always injects DNS guards (BR-2).'
      - 'dryRunCount budgeted <500ms (SC-04).'
      - 'Indexed-only — full-scan-equivalent compiles throw needs_index_warning (SC-03).'
    integration: 'Composite indexes on tracked_users; additive nullable cache columns on trigger_rule_configs.'

  - id: custom-rule-evaluator-and-throttle
    title: 'Stage B: custom_segment evaluator + throttle parity + template binding'
    description: |
      Plug custom_segment kind into the evaluator using the DSL compiler.
      - rules/index.ts: add customSegmentRule({projectId, predicate, prisma, compiler})
        that calls compilePredicate(predicate) and prisma.trackedUser.findMany({where}).
      - Update Prisma TriggerRule enum: ALTER TYPE ADD VALUE 'custom_segment' (Postgres
        ALTER TYPE … ADD VALUE — no transaction wrapper for the ALTER).
      - TriggerEvaluator dispatches custom_segment via the matcher.
      - EvaluatorSurvivor.templateId? added; TriggerRulesProcessor forwards to
        DraftOrchestrator.run({...,templateId}) when TriggerRuleConfig.templateId is set.
      - Throttle parity is automatic (frequencyPresetGate runs after the matcher); add
        a regression spec proving 25 matches → ≤20 drafts via per-project 20/hr ceiling.
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/<TS>_add_custom_segment_trigger_rule/migration.sql
      - services/api/src/modules/ai-engine/trigger-engine/rules/index.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/custom-segment.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/custom-segment.rule.spec.ts
      - services/api/src/modules/ai-engine/trigger-engine/trigger.evaluator.ts
      - services/api/src/modules/ai-engine/trigger-engine/trigger.evaluator.spec.ts
      - services/api/src/modules/ai-engine/trigger-engine/trigger-rules.processor.ts
      - services/api/src/modules/ai-engine/trigger-engine/trigger-rules.processor.spec.ts
    depends_on: [dsl-compiler-and-dryrun]
    verification: |
      check-types clean (TriggerRule.custom_segment typechecks). full test suite green.
      DB-inserted custom_segment row produces survivors. Throttle limits drafts to ≤20/hr.
    test_spec: |
      custom-segment.rule.spec.ts:
        - 5-user fixture, predicate matches 3 → exactly 3 RuleMatch entries.
        - Un-indexed predicate throws; evaluator catches and logs.
      trigger.evaluator.spec.ts (extend):
        - 8 standard + 1 custom rule project → all 9 evaluated in priority order.
      trigger-rules.processor.spec.ts (extend):
        - EvaluatorSurvivor.templateId forwarded to DraftOrchestrator.run.
    intake_ref: 'SC-05, SC-06'
    constraints:
      - 'Custom rules respect 20/hr/project throttle (SC-05).'
      - 'Custom rule can bind Template via templateId (SC-06).'
      - 'Custom rules cannot bypass DNS or frequency-preset gates (BR-2).'
    integration: 'Postgres ALTER TYPE ADD VALUE for custom_segment; no HTTP outbounds.'

  - id: trigger-rule-chat-tools
    title: 'Add 4 chat/MCP tools (compose / toggle / delete / clone) with confirmation gate'
    description: |
      4 new tools under services/api/src/modules/chat/tools/. All destructive=true,
      confirmationRequired=true. Reuse RedisConfirmationStore + AgentActionWriter.execute.

      af_compose_trigger_rule:
        Args: {projectId, name, predicateDsl, templateId?, priority?, naturalLanguagePrompt?}.
        Compile + dryRunCount in confirmation response. Insert TriggerRuleConfig
        kind=custom_segment via AgentActionWriter.

      af_toggle_trigger_rule:
        Args: {ruleId, enabled}. Toggle row.enabled (allowed for standard + custom).

      af_delete_trigger_rule:
        Args: {ruleId}. Refuses standard kinds (error standard_rule_not_deletable).
        Deletes custom_segment rules only.

      af_clone_trigger_rule:
        Args: {ruleId, newName, predicateOverride?}. Inserts a custom_segment row with
        predicate copied from source + override. Sets cloneOfRuleId for history.

      Tool count goes 18 → 22 (alphabetised slot between af_change_settings and af_edit_draft).
      tool-definitions.spec.ts updated. ChatToolServices grows the trigger-rule services.
      ChatModule imports TriggerRulesModule.
      System prompt updates: byte-stable DSL guidance.
    files:
      - services/api/src/modules/chat/tools/af-clone-trigger-rule.tool.ts
      - services/api/src/modules/chat/tools/af-compose-trigger-rule.tool.ts
      - services/api/src/modules/chat/tools/af-delete-trigger-rule.tool.ts
      - services/api/src/modules/chat/tools/af-toggle-trigger-rule.tool.ts
      - services/api/src/modules/chat/tools/__tests__/af-compose-trigger-rule.tool.spec.ts
      - services/api/src/modules/chat/tools/__tests__/af-clone-trigger-rule.tool.spec.ts
      - services/api/src/modules/chat/tools/__tests__/af-delete-trigger-rule.tool.spec.ts
      - services/api/src/modules/chat/tools/__tests__/af-toggle-trigger-rule.tool.spec.ts
      - services/api/src/modules/chat/tool-definitions.ts
      - services/api/src/modules/chat/tool-definitions.spec.ts
      - services/api/src/modules/chat/chat.types.ts
      - services/api/src/modules/chat/chat.module.ts
      - services/api/src/modules/chat/system-prompt.ts
      - services/api/src/modules/chat/index.ts
    depends_on: [custom-rule-evaluator-and-throttle]
    verification: |
      check-types + lint clean. tool-definitions length 22. Compose flow:
      first call → confirmation banner with audienceSize; second call (with token) → row +
      AgentAction. Standard-rule delete rejected. Byte-stable tool descriptions.
    test_spec: |
      af-compose-trigger-rule.tool.spec.ts:
        - First call → requiresConfirmation:true, audienceSize, predicatePreview.
        - Second call w/ token → row inserted + AgentAction emitted.
        - Un-indexed predicate → needs_index_warning, no row.
      af-toggle-trigger-rule.tool.spec.ts: standard rule toggle works; non-existent → 404.
      af-delete-trigger-rule.tool.spec.ts: custom delete works; standard refused.
      af-clone-trigger-rule.tool.spec.ts: clone produces custom_segment row, idempotency by key.
      chat.write-tools.e2e-spec.ts (extend): full conversational flow + MCP variant.
    intake_ref: 'SC-02, SC-07, SC-08'
    constraints:
      - 'Tool count 18 → 22; TOOL_DEFINITIONS alphabetical + byte-stable.'
      - 'AgentAction logs every create/toggle/delete/clone with before+after (SC-07).'
      - 'Standard rule kinds reserved — delete refuses, only toggle (BR-1).'
      - 'MCP confirmation flow reuses feature 05 pattern (SC-08).'
    integration: 'Wires TriggerRulesModule into ChatModule; tools auto-surface in MCP via chat/index.ts.'

  - id: settings-ui-trigger-rules-list
    title: 'Settings UI: trigger-rules list with toggle, delete, clone history'
    description: |
      Add "Trigger Rules" section to settings.tsx. List 8 standard + N custom rules with:
      kind, name, enabled toggle, priority, predicate preview, audienceSize, templateId link,
      updatedAt. Toggle/delete buttons. "Cloned to" history (cloneOfRuleId self-relation).
      "Refresh audience" button → POST /dry-run.

      New REST surface (services/api/src/modules/trigger-rules/trigger-rules.controller.ts):
        GET /api/projects/:projectId/trigger-rules → list with cloneHistory.
        PATCH /api/projects/:projectId/trigger-rules/:ruleId → {enabled?, priority?}.
        DELETE /api/projects/:projectId/trigger-rules/:ruleId → refuses standard kinds.
        POST /api/projects/:projectId/trigger-rules/:ruleId/dry-run → returns count.

      Migration adds cloneOfRuleId String? + self-relation to TriggerRuleConfig.
      The chat clone tool from prior task is updated to set cloneOfRuleId.

      Note: REST endpoints do NOT emit AgentAction (founder-direct, not agent-mediated).
    files:
      - apps/web/src/routes/projects/settings.tsx
      - apps/web/src/services/trigger-rules.service.ts
      - apps/web/src/components/trigger-rules-section.tsx
      - apps/web/src/components/trigger-rules-section.test.tsx
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/<TS>_add_clone_of_rule_id/migration.sql
      - services/api/src/modules/trigger-rules/trigger-rules.controller.ts
      - services/api/src/modules/trigger-rules/trigger-rules.controller.spec.ts
      - services/api/src/modules/trigger-rules/trigger-rules.service.ts
      - services/api/src/modules/trigger-rules/trigger-rules.service.spec.ts
      - services/api/src/modules/trigger-rules/dto/list-trigger-rules.dto.ts
      - services/api/src/modules/trigger-rules/dto/patch-trigger-rule.dto.ts
      - services/api/src/modules/trigger-rules/dto/dry-run-trigger-rule.dto.ts
      - services/api/src/modules/trigger-rules/trigger-rules.module.ts
      - services/api/src/modules/chat/tools/af-clone-trigger-rule.tool.ts
    depends_on: [trigger-rule-chat-tools]
    verification: |
      check-types, lint, full test suite green. GET returns 8 standard + N custom with
      cloneHistory. PATCH on standard rule with predicateJson body → 422
      standard_rule_predicate_immutable. DELETE on standard → 422 standard_rule_not_deletable.
      Frontend toggle click fires service + optimistic update.
    test_spec: |
      trigger-rules.controller.spec.ts:
        - GET happy path; sorted by priority asc.
        - PATCH {enabled:false} on standard → succeeds.
        - PATCH {predicateJson:{...}} on standard → 422 standard_rule_predicate_immutable.
        - DELETE standard → 422 standard_rule_not_deletable.
        - DELETE custom → 204; row removed.
        - POST dry-run updates lastDryRunAt + lastDryRunCount.
        - Non-owner project → 404.
      trigger-rules-section.test.tsx:
        - Renders 8 standard + 2 custom rules from fixture.
        - Toggle click fires service; row updates optimistically.
        - Delete button hidden for standard; visible for custom.
        - Cloned-to subtable populated.
        - Refresh-audience updates audienceSize.
      af-clone-trigger-rule.tool.spec.ts (extend): cloned row has cloneOfRuleId set.
    intake_ref: 'SC-07'
    constraints:
      - 'Standard rules: only toggle/reprioritize, never delete or predicate-edit (BR-1).'
      - 'JWT-guarded; ProjectsService.getOwned ownership check.'
      - 'Frontend Luxon-only date rendering.'
    integration: 'New REST surface /api/projects/:projectId/trigger-rules/*. clone_of_rule_id self-FK.'

execution_order:
  - trigger-rules-stage-a-refactor
  - dsl-compiler-and-dryrun
  - custom-rule-evaluator-and-throttle
  - trigger-rule-chat-tools
  - settings-ui-trigger-rules-list

risks:
  - 'Refactor regression: 8 standard matchers may produce different survivors after
    constants → predicateJson migration. Mitigated by parity snapshot test in Stage A.'
  - 'DSL operator allowlist completeness: too narrow → "unknown operator" for legitimate
    phrasings. Mitigated by table-driven tests + additive Zod refinements path.'
  - 'dryRunCount latency on millions of TrackedUsers: take:1001 cap protects shape, not
    statement-time. Mitigated by 500ms timeout + composite indexes; traits-only predicates
    surface needs_index_warning.'
  - 'Throttle bypass: custom rule matching 1000 users could explode draft generation.
    Mitigated because frequencyPresetGate runs AFTER matcher + DraftOrchestrator enforces
    20/hr ceiling — proven by spy-count regression test.'
  - 'MCP confirmation flow: 4 new write tools must round-trip through loopback gate (feature
    05). Mitigated by piggybacking on AgentActionWriter; e2e spec extended for surface=mcp_stdio.'
  - 'Migration order: ALTER TYPE TriggerRule ADD VALUE custom_segment cannot be in a tx
    in older Postgres; Postgres 16 (in use) supports it. Migration explicit no-tx wrapper.'

assumptions:
  - 'intent_qa Q1: DSL is the security boundary; LLM never produces Prisma fragments.'
  - 'intent_qa Q2: Stage A (refactor) and Stage B (custom + DSL) split for blast radius.'
  - 'TriggerRuleConfig already shipped by feature 01 with predicateJson + templateId + (projectId, kind) partial unique.'
  - 'feature 02 defineTool + feature 05 AgentActionWriter + feature 08 brought tools to 18; this feature adds 4 → 22.'
  - 'Custom-rule frequency cap enforced by existing frequencyPresetGate + DraftOrchestrator — only regression coverage needed.'
  - 'Founder-direct REST mutations do NOT emit AgentAction (audit log is for agent-mediated actions only).'

coverage:
  - { requirement_id: 'SC-09-01', text: '8 standard rules read predicates from TriggerRuleConfig; behavior byte-identical', covered_by: [trigger-rules-stage-a-refactor] }
  - { requirement_id: 'SC-09-02', text: 'Founder NL → DSL preview + audienceSize + confirmation; apply writes row', covered_by: [trigger-rule-chat-tools, dsl-compiler-and-dryrun] }
  - { requirement_id: 'SC-09-03', text: 'DSL compiler → indexed Prisma queries; unsafe → needs_index_warning', covered_by: [dsl-compiler-and-dryrun] }
  - { requirement_id: 'SC-09-04', text: 'dryRunCount <500ms via budgeted query', covered_by: [dsl-compiler-and-dryrun] }
  - { requirement_id: 'SC-09-05', text: 'Custom rule frequency caps respect 20/hr/project throttle', covered_by: [custom-rule-evaluator-and-throttle] }
  - { requirement_id: 'SC-09-06', text: 'Custom rule binds Template; drafts render from it', covered_by: [custom-rule-evaluator-and-throttle] }
  - { requirement_id: 'SC-09-07', text: 'AgentAction logs every rule mutation with before+after', covered_by: [trigger-rule-chat-tools] }
  - { requirement_id: 'SC-09-08', text: 'MCP clients can manage trigger rules via same tools', covered_by: [trigger-rule-chat-tools] }
  - { requirement_id: 'BR-09-01', text: 'Standard rule kinds reserved; cannot be deleted, only disabled', covered_by: [trigger-rules-stage-a-refactor, trigger-rule-chat-tools, settings-ui-trigger-rules-list] }
  - { requirement_id: 'BR-09-02', text: 'Custom rules cannot bypass throttle/DNS gates; compiler injects guards', covered_by: [dsl-compiler-and-dryrun, custom-rule-evaluator-and-throttle] }
  - { requirement_id: 'BR-09-03', text: 'DSL is constrained JSON, not free SQL; LLM cannot inject queries', covered_by: [dsl-compiler-and-dryrun] }

lint_commands: ['pnpm lint', 'pnpm check-types']
test_commands: ['pnpm --filter ./services/api test']
test_coverage_pct: 0.85
```
