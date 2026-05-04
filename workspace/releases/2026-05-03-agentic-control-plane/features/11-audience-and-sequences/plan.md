# Plan — Feature 11: Audience + Sequence

Goal: Saved-segment Audiences (DSL-backed) + multi-step Sequences. Audience reuses feature 09's DSL compiler. Sequence runs on its own 5-min cron + routes through DraftOrchestrator (inherits 20/hr throttle, quiet hours, DNS gate, suppression).

```yaml
# plan output
tasks:
  - id: schema-runtime-extensions
    title: 'Migration: SequenceEnrollment.projectId + active-enrollment partial unique + Audience cron index'
    description: |
      Feature 01 already shipped Audience / Sequence / SequenceStep / SequenceEnrollment
      models. Audience uses cachedCount + cachedAt (NOT estimatedSize). Pure additive:
      - Add sequence_enrollments.project_id (UUID, NOT NULL after backfill).
      - Backfill from sequences.project_id within one tx, then SET NOT NULL.
      - Partial unique CREATE UNIQUE INDEX one_active_enrollment_per_user_per_project
        ON sequence_enrollments (project_id, tracked_user_id) WHERE exited_at IS NULL.
      - Composite index [projectId, exitedAt] for sweeper queries.
      - Composite index on Audience [projectId, cachedAt] for the 15-min cron.
      Document the partial unique in the schema-header comment block (alongside
      one_default_per_project, trigger_rule_kind_unique_per_project, agent_actions_idempotency).
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/<TS>_audiences_and_sequences_runtime/migration.sql
    depends_on: []
    verification: |
      prisma migrate deploy applies cleanly. EXPLAIN of partial unique confirms
      WHERE exited_at IS NULL. Insert of two active rows for same (projectId,
      trackedUserId) raises P2002 unique violation. EXPLAIN ANALYZE on per-project
      sweeper query confirms index scan, not seq scan.
    test_spec: |
      sequence-enrollment.int-spec.ts:
        - Migration round-trip on fresh DB.
        - Two active enrollments same (projectId, trackedUserId) → P2002.
        - After exited_at=now() on row 1, third insert succeeds.
        - Sweeper query EXPLAIN uses (projectId, exitedAt) index.
    intake_ref: 'gaps:Audience, Sequence (feature 01); domain_model:SequenceEnrollment'
    constraints:
      - 'Schema additions purely additive — no model body changes.'
      - 'Partial unique enforces business_rule 1 at DB level.'
    integration: 'Local Prisma + Postgres only.'

  - id: audiences-module
    title: 'AudiencesModule: CRUD + DSL compilation + 15-min recount cron'
    description: |
      New module. Public surface:
        AudiencesService.create({projectId, name, predicateJson}):
          parses via PredicateDsl (feature 09); compilePredicate() validates +
          throws NeedsIndexWarning if no indexed field. 422/413 error codes.
          Persists Audience row; calls AudienceRecountService.recompute inline
          so /users chip shows count immediately.
        AudiencesService.list(projectId): returns rows.
        AudiencesService.delete(audienceId, projectId): pre-check no enabled
          TriggerRuleConfig references audienceId → 409 in_use otherwise.
        AudiencesService.liveCount(audienceId, projectId): bypasses cachedCount
          (business_rule 3).
        AudiencesService.applyAudienceToWhere(audienceId, projectId, baseWhere):
          composes compiled where with baseWhere via AND (used by trigger-engine).

      AudienceRecountProcessor (BullMQ, concurrency=1, repeat */15 * * * *):
        SELECTs audiences WHERE cachedAt < now()-15min ORDER BY cachedAt NULLS FIRST;
        UPDATEs cachedCount + cachedAt per row in single tx. Resilient on per-row error.

      Reuse {compilePredicate, PredicateDsl, NeedsIndexWarning} via barrel from
      services/api/src/modules/trigger-rules/index.js.

      Controller: GET/POST/DELETE /api/projects/:projectId/audiences. JWT-guarded.
    files:
      - services/api/src/modules/audiences/audiences.module.ts
      - services/api/src/modules/audiences/audiences.controller.ts
      - services/api/src/modules/audiences/audiences.controller.spec.ts
      - services/api/src/modules/audiences/audiences.service.ts
      - services/api/src/modules/audiences/audiences.service.spec.ts
      - services/api/src/modules/audiences/audience-recount.processor.ts
      - services/api/src/modules/audiences/audience-recount.processor.spec.ts
      - services/api/src/modules/audiences/audience-recount.scheduler.ts
      - services/api/src/modules/audiences/dto/list-audiences.dto.ts
      - services/api/src/modules/audiences/dto/save-audience.dto.ts
      - services/api/src/modules/audiences/index.ts
      - services/api/src/queues/queue-names.ts
      - services/api/src/app.module.ts
      - services/api/src/modules/trigger-rules/index.ts
      - services/api/src/modules/trigger-rules/trigger-rules.module.ts
    depends_on: [schema-runtime-extensions]
    verification: |
      check-types + lint clean. Recount cron updates cachedCount + cachedAt.
      liveCount() bypasses cache.
    test_spec: |
      audiences.service.spec.ts:
        - create() Zod-validates → 422 on unknown operator.
        - create() throws 413 needs_index_warning on un-indexed predicate.
        - create() persists row + inline recount.
        - liveCount() returns COUNT(*) bypassing cachedCount.
        - applyAudienceToWhere composes with AND.
      audience-recount.processor.spec.ts:
        - Selects only cachedAt < now()-15min.
        - Updates cachedCount + cachedAt in single tx per row.
        - Resilient: one row's error doesn't abort batch.
      audiences.controller.spec.ts:
        - POST happy → row + AgentAction.
        - DELETE 409 in_use when TriggerRuleConfig references it.
    intake_ref: 'SC-01, SC-02, SC-07'
    constraints:
      - 'DSL compiler reused from feature 09; not re-implemented.'
      - 'cachedCount + cachedAt fields used (not estimatedSize).'
      - 'Recount cron is */15 min via BullMQ scheduler.'
    integration: 'Reuses feature 09 DSL compiler + DryRunCount approach.'

  - id: sequences-module
    title: 'SequencesModule: CRUD + enrollment + Sequence-Tick cron + throttle parity'
    description: |
      New module. Public surface:
        SequencesService.create({projectId, name, audienceId?, steps[]}):
          validates each step.templateId is project-owned + status='active'.
          Returns Sequence (status='draft').
        SequencesService.activate / pause / resume.
        SequenceEnrollmentService.enroll(sequenceId, trackedUserId):
          BR-1: SELECT ... FOR UPDATE WHERE projectId=? AND trackedUserId=?
          AND exitedAt IS NULL. If any → already_enrolled with conflictingSequenceId.
          Else INSERT enrollment with currentStep=0, nextSendAt=now+steps[0].delayHours.
          Race protection: catch P2002 from partial unique → already_enrolled.
        SequenceEnrollmentService.reEnroll(sequenceId, trackedUserId, confirmationToken):
          terminates prior (exitedAt=now, exitReason='superseded') in same tx as
          new INSERT. Atomicity preserved by partial unique.
        SequenceEnrollmentService.pauseSequence(sequenceId): bulk update
          enrollments' nextSendAt=NULL; preserves currentStep.
        SequenceEnrollmentService.resumeSequence: nextSendAt=now() for paused.

      Sequence-Tick cron (BullMQ, '*/5 * * * *', concurrency=1):
        Per active project:
          1. SELECT enrollments WHERE projectId=? AND exitedAt IS NULL AND
             nextSendAt <= now() ORDER BY trackedUser.engagementScore DESC LIMIT 20.
          2. For each: load currentStep; call DraftOrchestrator.run({
             triggerRule: 'custom_segment', templateId: step.templateId,
             sequenceEnrollmentId, sequenceStepId }).
          3. After draft created: advance enrollment.currentStep++,
             nextSendAt = now + nextStep.delayHours, OR exit if last step.
          4. exit_on_reply: if Sequence.exitOnReply AND user has Reply since
             enrolledAt → exit reason='replied'.
        DraftOrchestrator.run already enforces throttle, quiet hours, DNS, suppression.

      DraftOrchestrator extension: accept optional sequenceEnrollmentId +
      sequenceStepId; persist on Draft row (columns already exist per feature 01).
    files:
      - services/api/src/modules/sequences/sequences.module.ts
      - services/api/src/modules/sequences/sequences.controller.ts
      - services/api/src/modules/sequences/sequences.controller.spec.ts
      - services/api/src/modules/sequences/sequences.service.ts
      - services/api/src/modules/sequences/sequences.service.spec.ts
      - services/api/src/modules/sequences/sequence-enrollment.service.ts
      - services/api/src/modules/sequences/sequence-enrollment.service.spec.ts
      - services/api/src/modules/sequences/sequence-tick.processor.ts
      - services/api/src/modules/sequences/sequence-tick.processor.spec.ts
      - services/api/src/modules/sequences/sequence-tick.scheduler.ts
      - services/api/src/modules/sequences/dto/
      - services/api/src/modules/sequences/index.ts
      - services/api/src/queues/queue-names.ts
      - services/api/src/app.module.ts
      - services/api/src/modules/ai-engine/draft-orchestrator.service.ts
    depends_on: [schema-runtime-extensions]
    verification: |
      check-types + lint clean. Concurrent enroll attempts → P2002. reEnroll
      with token terminates prior atomically. 1000-user × 3-step fixture: tick
      generates ≤20 drafts ordered by engagementScore desc.
    test_spec: |
      sequence-enrollment.service.spec.ts:
        - enroll() x2 same user → already_enrolled + conflictingSequenceId.
        - reEnroll() with token: prior exitReason='superseded' + new in same tx.
        - reEnroll() without token → 412 confirmation_required.
        - pauseSequence bulk-updates nextSendAt=NULL; resumeSequence sets to now.
      sequence-tick.processor.spec.ts:
        - 1000 enrollments × 3 steps → ≤20 drafts; remaining 980 unchanged.
        - Order matches engagementScore DESC.
        - DraftOrchestrator-mock asserts {sequenceEnrollmentId, sequenceStepId,
          templateId} triplet passed.
        - QuietHoursError → enrollment NOT advanced; nextSendAt deferred.
        - exit_on_reply: enrollment exits with reason='replied' when Reply
          received after enrolledAt.
      sequences.controller.spec.ts:
        - POST /sequences with audienceId + 3 steps → Sequence created.
        - Pause → all enrollments paused; AgentAction beforeState + afterState.
    intake_ref: 'SC-03, SC-04, SC-05; BR-1, BR-2; intent_qa Q1'
    constraints:
      - 'BR-1: one-active-per-project enforced via DB partial unique + app check.'
      - 'BR-2: throttle/quiet/DNS/suppression inherited via DraftOrchestrator (no private send path).'
      - 'Sequence-Tick is a NEW dedicated queue (not reused from trigger-rules).'
    integration: 'Wires into existing DraftOrchestrator (feature 01); no HTTP outbounds.'

  - id: chat-tools-7
    title: '7 chat tools (audience + sequence) + trigger-engine audienceId resolution'
    description: |
      All 7 follow feature 05 confirmation-gate pattern.

      af_save_audience (write, confirmation): cohort_too_large guard (>5000).
        Returns audienceId + cachedCount.
      af_list_audiences (read): up to 50 audiences sorted by createdAt desc.
      af_pause_audience (write, confirmation): uses LIVE count (BR-3); cap 1000.
        Bulk-update TrackedUser.manuallyDisabled. AgentAction beforeState=
        {count, sample[10]} afterState={pausedCount}.
      af_create_sequence (write, confirmation): args {name, audienceId?, steps[]}.
        Validates templateIds project-owned. Returns {sequenceId, previewSteps[]}.
      af_enroll_user_in_sequence (write, confirmation): {sequenceId, externalUserId
        | trackedUserId, confirm?}. Returns {result: 'enrolled' |
        'already_enrolled', conflictingSequenceId?, firstSendAt?}.
      af_pause_sequence / af_resume_sequence: thin wrappers.

      Tool count 24 → 31. Update tool-definitions.spec.ts length + alphabetical
      sort. New names slot: af_create_sequence (between af_compose_trigger_rule
      and af_delete_trigger_rule), af_enroll_user_in_sequence, af_list_audiences,
      af_pause_audience, af_pause_sequence, af_resume_sequence, af_save_audience.

      Trigger-engine extension: in trigger.evaluator.ts, when TriggerRuleConfig
      has audienceId AND audience exists → AND audience compiled where with rule's
      own predicateJson where. TriggerRuleRun row records audienceSizeAtRun.
    files:
      - services/api/src/modules/chat/tools/af-save-audience.tool.ts
      - services/api/src/modules/chat/tools/af-list-audiences.tool.ts
      - services/api/src/modules/chat/tools/af-pause-audience.tool.ts
      - services/api/src/modules/chat/tools/af-create-sequence.tool.ts
      - services/api/src/modules/chat/tools/af-enroll-user-in-sequence.tool.ts
      - services/api/src/modules/chat/tools/af-pause-sequence.tool.ts
      - services/api/src/modules/chat/tools/af-resume-sequence.tool.ts
      - services/api/src/modules/chat/tools/__tests__/ (7 spec files)
      - services/api/src/modules/chat/tool-definitions.ts
      - services/api/src/modules/chat/tool-definitions.spec.ts
      - services/api/src/modules/chat/chat.tool-registry.ts
      - services/api/src/modules/chat/chat.module.ts
      - services/api/src/modules/chat/chat.types.ts
      - services/api/src/modules/chat/system-prompt.ts
      - services/api/src/modules/chat/index.ts
      - services/api/src/modules/ai-engine/trigger-engine/trigger.evaluator.ts
      - services/api/src/modules/ai-engine/trigger-engine/trigger.evaluator.spec.ts
    depends_on: [audiences-module, sequences-module]
    verification: |
      check-types + lint clean. Tool count 31. Confirmation flow round-trips.
      Trigger evaluator composes audience where with rule predicate.
    test_spec: |
      af-save-audience.tool.spec.ts: happy + cohort_too_large + predicate_invalid.
      af-pause-audience.tool.spec.ts: uses LIVE count not cached (BR-3).
      af-enroll-user-in-sequence.tool.spec.ts: already_enrolled +
        confirmed reEnroll with token.
      tool-definitions.spec.ts: length=31; alphabetical sort verified.
      trigger.evaluator.spec.ts (extend): rule with audienceId+predicateJson
        → query is composed AND.
    intake_ref: 'SC-02, SC-04, SC-06, SC-07, SC-08; BR-1, BR-3'
    constraints:
      - 'Tool count 24 → 31; TOOL_DEFINITIONS alphabetical + byte-stable.'
      - 'AgentAction every audience CRUD + sequence start/pause/resume (SC-07).'
      - 'cohort_too_large guard at 5000 (save) and 1000 (pause); BR-3 live count.'
    integration: 'Tools auto-surface in MCP via chat/index.ts.'

  - id: web-audience-chips-and-sequences-route
    title: 'Web: Audience filter chips on /users + /sequences route + sequence wizard'
    description: |
      /users page: horizontal AudienceChip strip above existing lifecycleStage
      dropdown. Each chip shows {name, cachedCount, ageMs}. Click → filter
      via GET /users?audienceId=...; … menu has [Pause cohort] [Delete audience].

      /sequences route (NEW): table with status badge (draft/active/paused),
      step count, total enrollments, last-activity. Row click → side panel with
      SequenceStep list (template name, delayHours, variantKey). Pause/resume
      buttons (AlertDialog confirm). 'New sequence' wizard (3 steps: pick
      audience → pick templates → review delays). 30s polling for enrollment counts.

      Date formatting via apps/web/src/lib/date-utils.ts (Luxon-only).
    files:
      - apps/web/src/routes/projects/users.tsx
      - apps/web/src/routes/projects/users.test.tsx
      - apps/web/src/routes/projects/sequences.tsx
      - apps/web/src/routes/projects/sequences.test.tsx
      - apps/web/src/app.tsx
      - apps/web/src/components/audience-chip.tsx
      - apps/web/src/components/audience-chip.test.tsx
      - apps/web/src/components/sequence-step-list.tsx
      - apps/web/src/lib/api/audiences.ts
      - apps/web/src/lib/api/sequences.ts
    depends_on: [chat-tools-7]
    verification: |
      web check-types + lint clean. Tests cover chip click → filter, sequence
      list render, pause/resume confirm, wizard happy path.
    test_spec: |
      users.test.tsx: 2 chips with cachedCount; click → audienceId param;
        empty state copy when no audiences.
      sequences.test.tsx: table render with status badges; row click →
        side panel with steps; pause confirm → POST /pause → status flips;
        wizard happy → POST /sequences with correct payload.
      audience-chip.test.tsx: clicking emits onSelect callback with audienceId.
      All timestamps via formatRelative helper (Luxon).
    intake_ref: 'SC-02, SC-05'
    constraints:
      - 'No new shadcn primitives; no new state library.'
      - 'Luxon-only dates.'
      - 'TZ=UTC tests.'
    integration: 'Consumes new REST endpoints from tasks 2 + 3.'

execution_order:
  - schema-runtime-extensions
  - audiences-module
  - sequences-module
  - chat-tools-7
  - web-audience-chips-and-sequences-route

risks:
  - 'Schema status: feature 01 already shipped Audience/Sequence models. Plan must
    extend, not duplicate. Audience uses cachedCount+cachedAt (NOT estimatedSize).
    Mitigation: explicit list of 3 changes only (column + 2 indexes).'
  - 'Sequence runner cron design: dedicated Sequence-Tick queue at */5min decouples
    from hourly trigger-rules cadence. Mitigation: throttle-parity regression test.'
  - 'Partial unique: app-layer race possible without DB-level constraint. Mitigation:
    raw-SQL CREATE UNIQUE INDEX WHERE exited_at IS NULL after backfilling projectId.'
  - 'Throttle bypass: naive tick processor calling sender directly defeats 20/hr cap.
    Mitigation: sequence steps ALWAYS go through DraftOrchestrator.run; processor
    test asserts no direct sender call path.'
  - 'Tool count growth (24 → 31, +29%): byte-stable cacheable system prompt grows.
    Mitigation: descriptions ≤120 chars; chat.prompt-cache.spec.ts assertion may
    need to switch to percentage of system prompt rather than absolute bytes.'

assumptions:
  - 'Audience/Sequence/SequenceStep/SequenceEnrollment shipped in feature 01;
    extend, do not duplicate. cachedCount + cachedAt are the cache columns.'
  - 'compilePredicate + PredicateDsl + NeedsIndexWarning reused from feature 09 trigger-rules.'
  - 'DraftOrchestrator.run inherits all safety gates; sequence steps route through it.'
  - 'intent_qa Q1: parallel enrollment forbidden → stacking-tax. Manual reEnroll
    requires confirmation_token (feature 05).'
  - 'intent_qa Q2: Audience and Sequence ship together; share DSL + TriggerRuleConfig binding.'

coverage:
  - { requirement_id: 'SC-11-01', text: 'Audience model w/ DSL + estimatedSize 15min cron', covered_by: [schema-runtime-extensions, audiences-module] }
  - { requirement_id: 'SC-11-02', text: 'Save Audience via chat → /users chip → reference by name', covered_by: [chat-tools-7, web-audience-chips-and-sequences-route] }
  - { requirement_id: 'SC-11-03', text: 'Sequence 3 steps × 1000 users via cron without bypassing 20/hr throttle', covered_by: [sequences-module] }
  - { requirement_id: 'SC-11-04', text: 'User in Sequence A cannot auto-enroll Sequence B; manual reassign requires confirm', covered_by: [schema-runtime-extensions, sequences-module, chat-tools-7] }
  - { requirement_id: 'SC-11-05', text: 'Pause Sequence pauses all enrollments; resume continues from same step', covered_by: [sequences-module, chat-tools-7, web-audience-chips-and-sequences-route] }
  - { requirement_id: 'SC-11-06', text: 'TriggerRuleConfig can target Audience by audienceId', covered_by: [chat-tools-7] }
  - { requirement_id: 'SC-11-07', text: 'AgentAction logs every audience CRUD + sequence start/pause/resume', covered_by: [audiences-module, sequences-module, chat-tools-7] }
  - { requirement_id: 'SC-11-08', text: 'MCP clients author Audiences and Sequences via shared registry', covered_by: [chat-tools-7] }
  - { requirement_id: 'BR-11-01', text: 'One active Sequence per project per user', covered_by: [schema-runtime-extensions, sequences-module, chat-tools-7] }
  - { requirement_id: 'BR-11-02', text: 'Sequence steps respect throttle/quiet/DNS/suppression', covered_by: [sequences-module] }
  - { requirement_id: 'BR-11-03', text: 'Audience cachedCount 15min; bulk ops use live count', covered_by: [audiences-module, chat-tools-7] }

lint_commands: ['pnpm lint', 'pnpm check-types']
test_commands: ['pnpm --filter ./services/api test', 'pnpm --filter ./apps/web test']
test_coverage_pct: 0.85
```
