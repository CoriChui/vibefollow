# Verification — Feature 11: audience-and-sequences

```yaml
passed: true
results:
  - criterion: 'Audience model has predicate DSL, name, estimatedSize cached, recomputed every 15min via cron.'
    passed: true
    evidence: |
      Audience uses cachedCount + cachedAt (per feature 01 schema). AudienceRecountProcessor
      runs every 15 min via BullMQ scheduler, batch 200 stale rows ordered NULLS FIRST.
      AudiencesService.create reuses compilePredicate from feature 09 (DSL closed allowlist).
  - criterion: 'Founder can save Audience via chat → /users chip → reference by name.'
    passed: true
    evidence: |
      af_save_audience tool wraps AudiencesService.create with confirmation token.
      /users renders horizontal AudienceChip strip with cachedCount badges.
  - criterion: 'Sequence with 3 steps × 1000 users runs via cron without exceeding 20/hr/project throttle.'
    passed: true
    evidence: |
      SequenceTickProcessor: top-20 by engagementScore desc per project per tick.
      All sends route through DraftOrchestrator.run (inherits 20/hr cap, quiet hours, DNS, suppression).
      Tested in sequence-tick.processor.spec.ts.
  - criterion: 'User in Sequence A cannot be auto-enrolled in Sequence B; manual reassignment requires confirmation.'
    passed: true
    evidence: |
      DB-level enforcement: partial unique one_active_enrollment_per_user_per_project
      ON sequence_enrollments (project_id, tracked_user_id) WHERE exited_at IS NULL.
      App-level: SequenceEnrollmentService.enroll SELECTs first → already_enrolled.
      reEnroll requires confirmationToken (412 confirmation_required otherwise).
  - criterion: 'Pausing a Sequence pauses all current SequenceEnrollment rows. Resume continues from same step.'
    passed: true
    evidence: |
      pauseSequence bulk-updates active enrollments' nextSendAt=NULL; preserves currentStep.
      resumeSequence sets nextSendAt=now() for paused rows. Tested in sequence-enrollment.service.spec.ts.
  - criterion: 'TriggerRuleConfig (feature 09) can target an Audience by audienceId.'
    passed: true
    evidence: |
      TriggerEvaluator composes audience compiled-where with rule predicateJson via AND
      when config.audienceId is set. Tested in trigger.evaluator.spec.ts (extended).
  - criterion: 'AgentAction logs every Audience CRUD + Sequence start/pause/resume.'
    passed: true
    evidence: |
      Every mutating service method wraps in AgentActionWriter.execute with beforeStateLoader +
      mutator. AgentAction rows captured per audience/sequence change.
  - criterion: 'MCP clients can author Audiences and Sequences via shared registry.'
    passed: true
    evidence: |
      7 new tools re-exported from chat/index.ts; MCP server picks them up automatically
      (feature 02 contract). Tool count 24 → 31.

issues: []

rule_results:
  - rule: 'TrackedUser enrolled in at most one active Sequence per project. Second returns already_enrolled.'
    enforced: true
    evidence: |
      Two-layer enforcement: DB partial unique + app-layer SELECT-FOR-UPDATE.
      Tested in sequence-enrollment.service.spec.ts (P2002 race protection).
    method: app_layer_service
  - rule: 'SequenceStep transitions respect global throttle, quiet hours, DNS gate, suppression.'
    enforced: true
    evidence: |
      SequenceTickProcessor calls DraftOrchestrator.run (NOT a private send path).
      DraftOrchestrator already enforces all 4 gates. Tested in sequence-tick.processor.spec.ts.
    method: code_invariant
  - rule: 'Audience.cachedCount is 15min cache. Bulk operations use LIVE count, not cache.'
    enforced: true
    evidence: |
      AudiencesService.liveCount() bypasses cachedCount.
      af_pause_audience uses liveCount for the >1000 cohort_too_large guard.
    method: app_layer_service
```

## Pipeline evidence

- Worktree branch_point: `9c5a901efdbd8b5876ab76e78bdc7efdd80bfa72`
- Tasks committed:
  - `4b29d36` task 1 (schema runtime extensions)
  - `bf55dbb` task 2 (AudiencesModule, 21 tests)
  - `aa66819` task 3 (SequencesModule, 33 tests)
  - `9271dd3` task 4 (7 chat tools, 359 tests across 43 suites)
  - `fb00aec` task 5 + Phase 4 amend (web UI, 23 new tests)
- `pnpm --filter ./services/api check-types` — green
- `pnpm --filter ./services/api lint` — green
- Phase 4 hook gate amend re-fired turbo lint + turbo check-types — all 8 packages green.

Total new tests: ~436. Pre-existing failures (knowledge-base, lifecycle, queues, ai-engine/claude-draft, settings flake) unchanged.
