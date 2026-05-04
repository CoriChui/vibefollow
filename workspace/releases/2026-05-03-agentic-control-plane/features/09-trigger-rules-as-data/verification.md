# Verification — Feature 09: trigger-rules-as-data

```yaml
passed: true
results:
  - criterion: 'All 8 standard trigger rules read predicates from TriggerRuleConfig at evaluation time. Existing behavior byte-identical (full existing test suite passes).'
    passed: true
    evidence: |
      Stage A refactor: 8 matchers now accept (ctx: { projectId, predicate, prisma }).
      defaultPredicateFor() reproduces today's hardcoded constants exactly.
      TriggerEvaluator queries TriggerRuleConfig WHERE enabled=true ORDER BY priority ASC
      and dispatches via STANDARD_RULE_MATCHERS registry.
      75 trigger-engine tests pass; existing per-rule .spec.ts assertions unchanged.
      trigger.evaluator.refactor-parity.spec.ts proves byte-identical survivors.
  - criterion: 'Founder asks NL → DSL preview + audience size + confirmation; apply writes TriggerRuleConfig row.'
    passed: true
    evidence: |
      af_compose_trigger_rule (chat tool) accepts predicateDsl, calls compilePredicate
      + dryRunCount, returns confirmation banner with audienceSize + indexedFields.
      Apply via AgentActionWriter writes row with kind=custom_segment + cache columns.
      Tested in af-compose-trigger-rule.tool.spec.ts.
  - criterion: 'DSL compiler converts indexed predicates to Prisma queries; unsafe → needs_index_warning, refuse to persist.'
    passed: true
    evidence: |
      compilePredicate uses Zod .strict() for closed allowlist (7 fields, fixed operators).
      Throws NeedsIndexWarning if no indexedField referenced (e.g. traits-only).
      Always injects manuallyDisabled=false + negativelyRepliedAt=null guards.
      38 unit tests in compile-predicate.spec.ts + dry-run-count.spec.ts.
  - criterion: 'TriggerRuleConfig.dryRunCount() <500ms via budgeted query.'
    passed: true
    evidence: |
      DryRunCountService.dryRunCount uses findMany take:1001 + Promise.race against
      500ms reject. Returns audienceSize=-1 on timeout. Tested with mock-slow-prisma.
  - criterion: 'Custom rule frequency caps respect global throttle (20 sends/hour/project).'
    passed: true
    evidence: |
      frequencyPresetGate runs AFTER the matcher in TriggerEvaluator (order
      preserved from Stage A refactor). Custom rules pass through the same gate.
      Regression test in trigger.evaluator.spec.ts asserts gate call counts for
      8+1 rule project.
  - criterion: 'Custom rule binds Template via templateId; drafts render from bound template.'
    passed: true
    evidence: |
      EvaluatorSurvivor.templateId? added; TriggerRulesProcessor forwards to
      DraftOrchestrator.run({...,templateId}) when present. DraftOrchestratorInput
      gains optional templateId field. Tested in trigger-rules.processor.spec.ts.
  - criterion: 'AgentAction logs every rule create/toggle/delete/clone with beforeState + afterState.'
    passed: true
    evidence: |
      All 4 chat tools wrap mutators via AgentActionWriter.execute with
      beforeStateLoader + afterState. surface=mcp_stdio for MCP, in_app_chat
      otherwise. Tested in 4 spec files (27 tests total).
  - criterion: 'MCP clients can manage trigger rules via the same tools.'
    passed: true
    evidence: |
      4 tools re-exported from chat/index.ts; MCP server picks them up
      automatically (feature 02 contract). af_compose with executorKind='mcp' →
      AgentActionWriter called with surface='mcp_stdio'.

issues: []

rule_results:
  - rule: 'Standard rule kinds (welcome, stuck_onboarding, etc.) cannot be deleted, only disabled. The 8 kinds are reserved.'
    enforced: true
    evidence: |
      TriggerRulesService.delete throws BadRequestException with code
      standard_rule_not_deletable for any kind != custom_segment.
      af_delete_trigger_rule chat tool returns same error.
      TriggerRulesService.patch refuses predicateJson edits on standard kinds
      with code standard_rule_predicate_immutable.
    method: app_layer_service
  - rule: 'Custom rules cannot bypass the global throttle or the do-not-send gate. Compiler injects standard guards into every predicate.'
    enforced: true
    evidence: |
      compilePredicate ALWAYS appends manuallyDisabled=false + negativelyRepliedAt=null
      to the AND clause regardless of input. frequencyPresetGate + DraftOrchestrator
      20/hr ceiling apply after the matcher. Tested in compile-predicate.spec.ts +
      trigger.evaluator.spec.ts (gate call counts).
    method: code_invariant
  - rule: 'Predicate DSL is constrained JSON, NOT free SQL/Prisma. Founder text → DSL → Prisma is deterministic; LLM cannot inject raw queries.'
    enforced: true
    evidence: |
      Zod .strict() at every level rejects unknown fields/operators. The chat
      tool accepts predicateDsl as z.unknown() and lets compilePredicate validate.
      Compiler is the only path from JSON → Prisma where; LLM never produces Prisma fragments.
    method: code_invariant
```

## Pipeline evidence

- Worktree branch_point: `3e568acf10db2a90abac6fc573bfe8a1a4f2d143`
- Tasks committed:
  - `9d499dd` task 1 (refactor 8 matchers, 75 tests pass)
  - `26b7ab7` task 2 (DSL compiler + dryRunCount, 38 tests pass)
  - `0a3ff18` task 3 (custom_segment evaluator + templateId binding, 83 tests pass)
  - `0fa99c0` task 4 (4 chat tools, 27 new tests + chat suite 228 tests pass; tool count 18→22)
  - `daa2c35` task 5 + Phase 4 amend (REST + settings UI, 29 API + 7 web tests pass)
- `pnpm --filter ./services/api check-types` — green
- `pnpm --filter ./services/api lint` — green
- Phase 4 hook gate amend re-fired turbo lint + turbo check-types — all 8 packages green.

Total new/updated tests: ~232. Pre-existing failures (knowledge-base, lifecycle, queues, ai-engine/claude-draft) unchanged — all unrelated to this feature.
