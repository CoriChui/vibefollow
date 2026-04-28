# Plan — feature 06-ai-engine

**Feature:** AI Decision Engine (hourly trigger rules, grounded Claude draft generation, escalation)
**Release:** 2026-04-24-foundations
**Generated:** 2026-04-28T06:01:48Z
**Plan model:** opus
**Worktree:** `../.ai-followups-worktrees/06-ai-engine`
**Branch:** `feature/06-ai-engine`

## Decomposition summary

The feature splits naturally into:

1. **Schema/types foundation** — Prisma models (`Setting`, `Draft`, `TriggerRuleRun`), enums (`TriggerRule`, `FrequencyPreset`, `TriggerRuleRunStatus`), env vars, shared Zod for LLM output schema.
2. **Trigger engine** — 8 rule matchers + frequency-preset gate + 5-rule do-not-send gate + BullMQ hourly cron + `TriggerRuleRun` writer.
3. **Claude generation** — Anthropic client with prompt caching, system-prompt assembly (calls `buildPromptCachePrefix` + appends KB top-5 from `KnowledgeRagService`), structured-JSON Zod parser.
4. **Content validator + escalation tagger** — post-generation guardrails (≤150 words, ≤50 chars, competitor-mention regex, no-AI-self-id, fake-urgency check) + escalation-decision logic (confidence<0.7, KB-coverage gap, negative-reply, paid→cancelled, asked-for-human).
5. **Module wiring + draft persistence** — NestJS module, end-to-end orchestrator that ties (gate → RAG → LLM → validate → escalate → persist Draft `pending` with `deadline_at`).

5 tasks, hitting the `max_tasks: 5` cap. Dependency graph is mostly linear (schema → engine + LLM + validator in parallel → orchestrator).

```yaml
# plan output
tasks:
  - id: schema-and-shared-types
    title: "Add Prisma models (Setting, Draft, TriggerRuleRun) + shared Zod LLM output schema + env vars"
    description: |
      Establish the persistence + type foundation for the AI engine.

      Prisma changes (services/api/prisma/schema.prisma + new migration):
      - Add `FrequencyPreset` enum {lite, balanced, aggressive} (mirrors existing
        shared Zod enum at packages/shared/src/types/draft.ts).
      - Add `TriggerRule` enum with the 8 hourly rules: welcome, stuck_onboarding,
        activation_nudge, conversion_push, trial_urgency, re_engagement,
        payment_failed, win_back.
      - Add `TriggerRuleRunStatus` enum {scheduled, completed, failed}.
      - Add `Setting` model on Project (one-to-one). Fields: project_id (unique),
        auto_send_enabled (Boolean, default true), deadline_hours (Int, default 3,
        check constraint {1,2,3,4,8,24}), quiet_hours_start (Int, default 22, range 0-23),
        quiet_hours_end (Int, default 8, range 0-23), frequency_preset (FrequencyPreset,
        default balanced), is_paused (Boolean, default false). All timestamps TIMESTAMPTZ.
        Add `manuallyDisabled` Boolean field on TrackedUser (default false) for the
        do-not-send gate (rule 5: client manually disabled this user).
      - Add `Draft` model: id, project_id, tracked_user_id, trigger_rule (enum),
        status (DraftStatus enum mirroring shared DraftStatus, default pending),
        subject, body_html, body_text, cta_text, cta_url, reasoning, confidence
        (Float), escalate_to_human (Boolean), escalation_reason (String?),
        deadline_at (TIMESTAMPTZ), created_at, updated_at. Indexes:
        (project_id, status, deadline_at), (tracked_user_id, created_at).
      - Add `TriggerRuleRun` model: id, project_id, started_at, completed_at?,
        status (TriggerRuleRunStatus), drafts_emitted (Int default 0), error (String?),
        index (project_id, started_at desc).

      Shared package additions (packages/shared/src):
      - types/draft.ts: extend with `TriggerRule` Zod enum (8 values).
      - schemas/llm-draft.ts (new): export `LlmDraftOutputSchema` Zod object enforcing
        subject (string, ≤50 chars), body_html (string), body_text (string, validated
        for ≤150 words), cta_text (string), cta_url (string url-able), reasoning
        (string), confidence (number 0..1), escalate_to_human (boolean),
        escalation_reason (string nullable). Word-count helper exported.
      - Re-export from index.ts.

      Env vars (env.ts Zod schema + .env.example):
      - ANTHROPIC_DRAFT_MODEL (default 'claude-sonnet-4-5-20250929').
      - ANTHROPIC_DRAFT_MAX_TOKENS (default 1024).
      - AI_ENGINE_HOURLY_CRON (default '0 * * * *' — top of every hour, UTC).
      - DRAFT_CONFIDENCE_ESCALATION_THRESHOLD (default 0.7).
      - AI_ENGINE_MIN_RECENT_INACTIVE_HOURS (default 4 — do-not-send rule 4).
      - Run pnpm generate:env to verify lockstep.
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/<timestamp>_ai_engine/migration.sql
      - packages/shared/src/types/draft.ts
      - packages/shared/src/schemas/llm-draft.ts
      - packages/shared/src/schemas/env.ts
      - packages/shared/src/index.ts
      - .env.example
    depends_on: []
    verification: |
      - prisma migrate dev applies cleanly; prisma generate produces compiling client.
      - pnpm --filter @ai-revenue-manager/api check-types passes.
      - pnpm --filter @ai-revenue-manager/api lint passes.
      - pnpm generate:env exits 0 (env.ts and .env.example in lockstep).
      - LlmDraftOutputSchema parses a valid sample and rejects: subject>50, body>150 words,
        confidence outside [0,1].
    test_spec: |
      - packages/shared/src/schemas/llm-draft.spec.ts: parses valid draft; rejects subject
        ≥51 chars; rejects body whose word count ≥151 (using word-count helper); rejects
        confidence < 0 and > 1; rejects missing required fields.
      - packages/shared/src/types/draft.spec.ts: TriggerRule enum has exactly 8 known values;
        FrequencyPreset enum has exactly 3; both are stable kebab-case-free identifiers.
      - services/api/test/prisma/schema-ai-engine.int-spec.ts (jest-int): inserts a Setting
        for a Project, asserts defaults (auto_send_enabled=true, deadline_hours=3,
        quiet_hours_start=22, quiet_hours_end=8, frequency_preset='balanced'); inserts a
        Draft with status pending and a future deadline_at; inserts a TriggerRuleRun row
        and transitions it scheduled → completed.
    intake_ref: "REQ-040, REQ-041, REQ-047, REQ-051, REQ-053"
    constraints:
      - "Draft body ≤ 150 words, one CTA, subject < 50 chars, never invent features not in KB, never mention competitors, no fake urgency, never self-identify as AI"
      - "All timestamps stored as TIMESTAMPTZ in UTC"

  - id: trigger-rules-engine
    title: "Hourly trigger-rules cron, 8 rule matchers, frequency-preset gate, do-not-send gate, TriggerRuleRun bookkeeping"
    description: |
      Build the BullMQ-driven hourly trigger-rule engine in
      services/api/src/modules/ai-engine/trigger-engine/.

      Components:
      - TriggerRulesScheduler (OnModuleInit): registers a repeatable BullMQ job on
        QueueName.TriggerRules using AI_ENGINE_HOURLY_CRON expression with stable
        jobId 'trigger-rules-hourly' and tz: 'UTC'. Pattern follows
        services/api/src/modules/lifecycle/lifecycle.scheduler.ts.
      - TriggerRulesProcessor (@Processor): on each tick, iterates over all
        Project rows where status='active' AND Setting.is_paused=false. For each
        project, calls TriggerEvaluator.evaluateProject(projectId) and writes a
        TriggerRuleRun row (started_at = now, completed_at on success, drafts_emitted
        from evaluator return, status=completed|failed, error captured on throw).
      - TriggerEvaluator service (project-scoped): loads project Setting; for each
        of the 8 rules in priority order, calls the matcher; for each matched
        TrackedUser, runs the do-not-send gate; for survivors, calls
        FrequencyPresetGate; for survivors, hands off to the draft-orchestrator
        (task draft-orchestrator) by enqueueing a per-user 'generate-draft' job
        on the same TriggerRules queue (or invokes orchestrator directly — pick
        the simplest path that still allows per-user error isolation).
      - 8 RuleMatchers (one per file under trigger-engine/rules/): pure functions
        taking (projectId, prisma) and returning {trackedUserId, ruleName} pairs:
        1. WelcomeRule — user_signed_up event, no welcome draft yet.
        2. StuckOnboardingRule — lifecycle=onboarding, ≥48h since signup,
           key_actions_done<2.
        3. ActivationNudgeRule — lifecycle=onboarding, missing one configured
           key action, 3+ days since last_event_at.
        4. ConversionPushRule — lifecycle=activated, on a trial, day 5–10 of trial.
        5. TrialUrgencyRule — trial_expiring within 48h, not converted.
        6. ReEngagementRule — lifecycle=at_risk for 3+ days.
        7. PaymentFailedRule — payment_failed event in last 24h, not yet drafted.
        8. WinBackRule — lifecycle=churned for 7+ days.
      - DoNotSendGate (services/ai-engine/trigger-engine/do-not-send.gate.ts): pure
        async function (trackedUser, settings, prisma) → {pass: boolean, reason?: string}.
        ALL 5 must pass (fail-closed): user not converted, not unsubscribed, no
        negative-reply on TrackedUser (read from a future Reply table — defensive:
        use `traits.last_reply_sentiment !== 'negative'` as the v0 stand-in),
        last_event_at older than AI_ENGINE_MIN_RECENT_INACTIVE_HOURS (4h), and
        TrackedUser.manually_disabled !== true.
      - FrequencyPresetGate (frequency-preset.gate.ts): given Setting.frequency_preset
        and the user's last_draft_at (computed via Prisma query against Draft table),
        enforces:
          - lite: ≤1 draft / 7d, min 5d interval.
          - balanced: ≤2 / 7d, min 48h.
          - aggressive: ≤3-4 / 7d, min 24h.
      - All Luxon-only date math.

      Wire BullModule.registerQueue({ name: QueueName.TriggerRules }) in the
      ai-engine module (next task adds the module file).
    files:
      - services/api/src/modules/ai-engine/trigger-engine/trigger-rules.scheduler.ts
      - services/api/src/modules/ai-engine/trigger-engine/trigger-rules.processor.ts
      - services/api/src/modules/ai-engine/trigger-engine/trigger.evaluator.ts
      - services/api/src/modules/ai-engine/trigger-engine/do-not-send.gate.ts
      - services/api/src/modules/ai-engine/trigger-engine/frequency-preset.gate.ts
      - services/api/src/modules/ai-engine/trigger-engine/trigger-engine.constants.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/welcome.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/stuck-onboarding.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/activation-nudge.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/conversion-push.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/trial-urgency.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/re-engagement.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/payment-failed.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/win-back.rule.ts
      - services/api/src/modules/ai-engine/trigger-engine/rules/index.ts
    depends_on:
      - schema-and-shared-types
    verification: |
      - lint + check-types + jest pass.
      - Scheduler registers exactly one repeatable job with jobId 'trigger-rules-hourly'.
      - Processor writes TriggerRuleRun row with status=completed and drafts_emitted
        count for every project tick.
      - Failing project does not break the tick — TriggerRuleRun(status=failed) is
        still written with error captured.
    test_spec: |
      - trigger-rules.scheduler.spec.ts: asserts queue.add called once with the
        repeatable pattern from AI_ENGINE_HOURLY_CRON; jobId stable across two
        onModuleInit calls (idempotent).
      - trigger-rules.processor.spec.ts: with 2 projects (one active, one paused),
        only the active one is evaluated; TriggerRuleRun rows are written
        (scheduled→completed); when evaluator throws, status=failed and error
        is persisted.
      - rules/*.rule.spec.ts (one per rule, 8 total): seeds project + tracked users
        matching/non-matching the rule; asserts matcher returns only matching IDs.
      - do-not-send.gate.spec.ts: 5 scenarios, each fails one of the 5 rules and
        confirms gate returns {pass: false, reason}; one all-pass scenario returns
        {pass: true}; fail-closed: when prisma throws, gate returns {pass: false}.
      - frequency-preset.gate.spec.ts: lite/balanced/aggressive each gated correctly
        on (count_in_window, last_draft_age) cases.
      - trigger.evaluator.spec.ts: end-to-end with mocked rules — composes
        do-not-send + frequency gates; only survivors reach the draft hand-off.
    intake_ref: "REQ-040, REQ-041, REQ-042"
    constraints:
      - "Do-not-send gate (5 conditions, all must pass; fail-closed) — applies to Draft, TrackedUser"
      - "All timestamps stored as TIMESTAMPTZ in UTC"
    integration: "trigger-rules-hourly"

  - id: claude-draft-generator
    title: "Anthropic Claude client with prompt caching, system-prompt assembly, structured-output parsing"
    description: |
      Build the LLM-call layer used by the orchestrator.

      Components in services/api/src/modules/ai-engine/:
      - prompts/system-prompt.ts: exports SYSTEM_INSTRUCTION constant — the static
        Revenue Manager identity + content rules text (REQ-044/REQ-045 verbatim:
        ≤150 words body, one CTA, subject ≤50 chars, never invent features not in
        KB, never mention competitors, no fake urgency, never self-identify as AI,
        prefer vagueness over wrong details, ground references in user actions).
        Also exports a builder buildAssistantUserPrompt(ctx) that formats the
        per-user dynamic context (lifecycle, key_actions_done, days_since_signup,
        triggering rule, RAG chunks). This is the NON-cached portion.
      - claude-draft.service.ts: wraps @anthropic-ai/sdk. Inject Anthropic via
        a NestJS provider that reads ANTHROPIC_API_KEY. Method:
        generateDraft(input: DraftGenInput): Promise<{ parsed: LlmDraftOutput,
        rawResponse: Anthropic.Message, retrievedChunks: RagQueryResultDto[] }>.
        Steps:
          1. Compute embedding of the query string (lifecycle stage + trigger rule +
             user traits summary). Reuse the OpenAI embeddings client from the
             knowledge-base module (import via its barrel — must not bypass).
             If a public embeddings service is not exported, add a thin adapter
             that calls the existing internal one — but DO NOT duplicate ada-002 logic.
             (Fallback: call the OpenAI client directly with EMBEDDING_MODEL env var.)
          2. KnowledgeRagService.queryTopK(projectId, embedding, KB_RAG_TOP_K).
          3. Build cacheable prefix via buildPromptCachePrefix({systemInstruction:
             SYSTEM_INSTRUCTION, projectName: ProductFacts.product_name,
             productFacts: stringifiedFactsAndTopChunks}).
          4. Anthropic.messages.create with:
             - model: ANTHROPIC_DRAFT_MODEL (env)
             - max_tokens: ANTHROPIC_DRAFT_MAX_TOKENS (env)
             - system: [{ type: 'text', text: cacheablePrefix,
                         cache_control: { type: 'ephemeral' } }]
             - messages: [{ role: 'user', content: buildAssistantUserPrompt(ctx) }]
          5. Extract first text block; JSON.parse; validate via
             LlmDraftOutputSchema (from @ai-revenue-manager/shared); throw
             DraftGenerationError on parse/validation failure (caller will write
             TriggerRuleRun.error and skip user).
      - DraftGenerationError class with code (e.g. 'INVALID_JSON',
        'SCHEMA_MISMATCH', 'API_ERROR') for downstream metrics/escalation.
      - All Anthropic SDK calls go through the claude-api skill pattern (system
        prompt is the cache prefix, dynamic user content is appended below).
    files:
      - services/api/src/modules/ai-engine/prompts/system-prompt.ts
      - services/api/src/modules/ai-engine/prompts/build-user-prompt.ts
      - services/api/src/modules/ai-engine/claude-draft.service.ts
      - services/api/src/modules/ai-engine/claude-draft.errors.ts
      - services/api/src/modules/ai-engine/anthropic.provider.ts
    depends_on:
      - schema-and-shared-types
    verification: |
      - lint + check-types + jest pass.
      - Anthropic.messages.create called with system block carrying
        cache_control: { type: 'ephemeral' } so prompt caching activates.
      - Output parsed strictly through LlmDraftOutputSchema.
      - On invalid JSON or schema mismatch, DraftGenerationError is thrown with
        a code, not a generic Error.
    test_spec: |
      - claude-draft.service.spec.ts: mocks the Anthropic client and the RAG
        service; asserts (a) system block uses cache_control ephemeral; (b)
        cacheable prefix is produced via buildPromptCachePrefix and contains
        SYSTEM_INSTRUCTION; (c) RAG queryTopK called with k=KB_RAG_TOP_K (default 5).
      - Successful path returns parsed LlmDraftOutput plus rawResponse +
        retrievedChunks; word-count of body_text ≤150 round-trips.
      - Invalid JSON in response → throws DraftGenerationError with
        code='INVALID_JSON'.
      - Schema mismatch (e.g., subject 51 chars) → throws DraftGenerationError
        with code='SCHEMA_MISMATCH'.
      - prompts/system-prompt.spec.ts: SYSTEM_INSTRUCTION includes the literal
        substrings 'never identify yourself as AI', 'no fake urgency', 'never
        invent features', and lists exactly 'one CTA'.
    intake_ref: "REQ-044, REQ-045, REQ-047"
    constraints:
      - "Draft body ≤ 150 words, one CTA, subject < 50 chars, never invent features not in KB, never mention competitors, no fake urgency, never self-identify as AI"
    integration: "Anthropic Messages API"

  - id: content-validator-and-escalation-tagger
    title: "Post-generation content validator + escalation tagger"
    description: |
      Build defense-in-depth validators that run AFTER Claude returns and BEFORE
      a Draft is persisted.

      Components in services/api/src/modules/ai-engine/:
      - validators/content-validator.ts: pure function
        validateDraftContent(parsed: LlmDraftOutput, retrievedChunks:
        RagQueryResultDto[], competitorList: string[]): ValidationResult
        ({ ok: boolean, violations: Array<{code: string, message: string}> }).
        Checks:
          - subject.length ≤ 50 (REQ-044).
          - bodyTextWordCount(body_text) ≤ 150 (REQ-044).
          - Single CTA: regex/heuristic — body_text contains at most one
            href-like or CTA-phrase (REQ-044).
          - No competitor mentions: case-insensitive scan of subject + body_text
            + body_html against `competitorList` (loaded from project settings or
            a static list). Empty list → no-op.
          - No fake urgency: regex against banned phrases ('LAST CHANCE',
            'expires today', 'only X left', 'act now', etc.). The list is a
            small constant in fake-urgency.terms.ts.
          - No AI self-identification: regex against 'as an AI', 'I am an AI',
            'language model', 'as a chatbot', 'I am ChatGPT|Claude'. Case
            insensitive. List in ai-self-id.terms.ts.
      - validators/escalation-tagger.ts: pure function
        tagEscalation(parsed: LlmDraftOutput, ctx: EscalationContext):
        { escalate: boolean, reason: string | null }. Triggers (REQ-046):
          - parsed.escalate_to_human === true → use parsed.escalation_reason.
          - parsed.confidence < DRAFT_CONFIDENCE_ESCALATION_THRESHOLD (0.7) →
            'low_confidence'.
          - ctx.kbCoverageScore < 0.4 (top RAG chunk score below threshold) →
            'topic_not_in_kb'.
          - ctx.userHasNegativeReply === true → 'negative_reply_history'.
          - ctx.subscriptionTransition === 'paid_to_cancelled' → 'churn_signal'.
          - ctx.userAskedForHuman === true → 'user_asked_for_human'.
        First-match-wins; precedence as listed.
      - validators/index.ts barrel.

      Hard rule: when a validator violation is detected, the draft is REJECTED
      (not silently rewritten). The orchestrator (next task) decides whether to
      retry, drop, or persist as escalated based on violation type.
    files:
      - services/api/src/modules/ai-engine/validators/content-validator.ts
      - services/api/src/modules/ai-engine/validators/escalation-tagger.ts
      - services/api/src/modules/ai-engine/validators/fake-urgency.terms.ts
      - services/api/src/modules/ai-engine/validators/ai-self-id.terms.ts
      - services/api/src/modules/ai-engine/validators/word-count.ts
      - services/api/src/modules/ai-engine/validators/index.ts
    depends_on:
      - schema-and-shared-types
    verification: |
      - lint + check-types + jest pass.
      - validateDraftContent returns ok=false with descriptive code for each rule
        when violated; ok=true for a clean sample.
      - tagEscalation correctly resolves all 5 conditions in precedence order.
    test_spec: |
      - content-validator.spec.ts: 8 cases — clean pass, subject 51 chars,
        body 151 words, two CTAs, competitor mention (case-insensitive 'Mailchimp'
        when 'mailchimp' is in list), fake urgency 'LAST CHANCE TODAY', AI self-id
        'as an AI assistant', body_html mentions competitor while body_text doesn't.
      - escalation-tagger.spec.ts: 7 cases — confidence 0.65 → 'low_confidence',
        confidence 0.75 + clean → escalate=false, kbCoverageScore 0.3 →
        'topic_not_in_kb', negative reply history, paid→cancelled, asked-for-human,
        parsed.escalate_to_human=true with custom reason.
      - word-count.spec.ts: counts split on whitespace + punctuation; ignores
        leading/trailing whitespace; multi-line counted correctly.
    intake_ref: "REQ-044, REQ-045, REQ-046"
    constraints:
      - "Draft body ≤ 150 words, one CTA, subject < 50 chars, never invent features not in KB, never mention competitors, no fake urgency, never self-identify as AI"
      - "Escalate-to-human flag (negative-sentiment reply, paid→cancelled, user asked for human, confidence<0.7, topic not in KB) — applies to Draft"

  - id: ai-engine-module-and-orchestrator
    title: "AI-engine NestJS module + draft orchestrator that ties trigger → RAG → LLM → validate → persist Draft"
    description: |
      The aggregation task that wires everything into a runnable feature.

      Components in services/api/src/modules/ai-engine/:
      - ai-engine.module.ts: imports PrismaModule, KnowledgeBaseModule (for
        KnowledgeRagService), BullModule.registerQueue({ name:
        QueueName.TriggerRules }). Providers: AnthropicProvider, ClaudeDraftService,
        TriggerRulesScheduler, TriggerRulesProcessor, TriggerEvaluator,
        DraftOrchestrator, DoNotSendGate, FrequencyPresetGate, RuleMatchers,
        validators (re-exported from validators/index.ts). Exports
        DraftOrchestrator (consumed by the next feature 07).
      - draft-orchestrator.service.ts: per-user pipeline:
          1. Reload TrackedUser + Project + Setting + ProductFacts from prisma.
          2. Re-run DoNotSendGate (defensive — state may have changed).
          3. ClaudeDraftService.generateDraft(...) → { parsed, retrievedChunks }.
          4. validateDraftContent(parsed, retrievedChunks, competitorList).
             - On violation: log + bail (no Draft row written; return
               {action:'rejected', violations}). NO retry in v0; surfaced as
               telemetry.
          5. tagEscalation(parsed, ctx) where ctx is built from {parsed,
             retrievedChunks[0].score as kbCoverageScore, userHasNegativeReply
             (from traits or future Reply table), subscriptionTransition (from
             recent events), userAskedForHuman (heuristic from prior reply text
             or trait flag)}.
          6. Compute deadline_at = now + Setting.deadline_hours; if the
             resulting instant lands inside Setting.quiet_hours window in
             Project.timezone, push it forward to quiet_hours_end of the
             current/next day (use Luxon DateTime.fromObject with zone). Store
             UTC.
          7. Persist Draft row: status = escalation.escalate ? 'escalated' :
             'pending'; populate trigger_rule, all LlmDraftOutput fields,
             deadline_at, escalation.reason. Wrap in a single prisma transaction
             alongside any side-state updates.
          8. Return {action: 'persisted', draftId, status}.
      - The TriggerRulesProcessor invokes DraftOrchestrator.run({projectId,
        trackedUserId, triggerRule}) inside a per-user try/catch so one user's
        failure doesn't kill the project tick. Increment TriggerRuleRun.drafts_emitted
        on each successful persist (regardless of pending vs escalated).
      - Module is added to AppModule.imports.

      Reuse buildPromptCachePrefix (already exists in knowledge-base) — never
      reimplement.
    files:
      - services/api/src/modules/ai-engine/ai-engine.module.ts
      - services/api/src/modules/ai-engine/draft-orchestrator.service.ts
      - services/api/src/modules/ai-engine/index.ts
      - services/api/src/modules/ai-engine/CLAUDE.md
      - services/api/src/app.module.ts
    depends_on:
      - trigger-rules-engine
      - claude-draft-generator
      - content-validator-and-escalation-tagger
    verification: |
      - lint + check-types + jest pass.
      - End-to-end test (jest-int): trigger an hourly tick on a seeded project
        with 1 matching user; observe a Draft row with status=pending,
        deadline_at = now + 3h shifted out of quiet hours, trigger_rule populated.
      - When mocked Claude returns confidence=0.5, the persisted Draft has
        status=escalated and escalation_reason='low_confidence'.
      - When validator detects a competitor mention, no Draft row is written and
        TriggerRuleRun.drafts_emitted does not increment.
      - When deadline_at falls in quiet hours (e.g. project tz='America/New_York'
        at 23:00), the persisted deadline_at is the next day's quiet_hours_end
        (08:00 NY local), stored as TIMESTAMPTZ UTC.
      - AppModule loads ai-engine module without circular-import errors.
    test_spec: |
      - draft-orchestrator.spec.ts (unit): mocks Claude + RAG + validators; covers
        (a) happy path → persisted pending; (b) escalation path → persisted
        escalated with reason; (c) validator-violation path → no row, returns
        rejected; (d) do-not-send re-check fails → no LLM call, returns skipped;
        (e) deadline pushed past quiet hours: project tz='America/New_York',
        Setting.deadline_hours=3, evaluation at 21:30 NY → deadline = next 08:00
        NY (asserted in UTC).
      - draft-orchestrator.int-spec.ts (jest-int, TZ=UTC): seeds project + tracked
        user matching welcome rule; runs DraftOrchestrator.run; asserts a Draft
        row exists with status='pending', deadline_at within expected window.
      - ai-engine.module.spec.ts: NestJS testing harness loads the module; all
        providers resolve; KnowledgeBaseModule.KnowledgeRagService is injectable;
        BullMQ queue 'trigger-rules' is registered.
      - End-to-end via TriggerRulesProcessor: mock evaluator yields one user;
        orchestrator persists draft; TriggerRuleRun.drafts_emitted == 1.
    intake_ref: "REQ-040, REQ-046, REQ-047, REQ-053"
    constraints:
      - "Do-not-send gate (5 conditions, all must pass; fail-closed) — applies to Draft, TrackedUser"
      - "Escalate-to-human flag (negative-sentiment reply, paid→cancelled, user asked for human, confidence<0.7, topic not in KB) — applies to Draft"
      - "Draft body ≤ 150 words, one CTA, subject < 50 chars, never invent features not in KB, never mention competitors, no fake urgency, never self-identify as AI"
      - "All timestamps stored as TIMESTAMPTZ in UTC"
    integration: "Anthropic Messages API"

execution_order:
  - schema-and-shared-types
  - trigger-rules-engine
  - claude-draft-generator
  - content-validator-and-escalation-tagger
  - ai-engine-module-and-orchestrator

risks:
  - "Reply table does not exist in this release — do-not-send rule 3 (negative-reply) and escalation tagger inputs (userHasNegativeReply, userAskedForHuman) must rely on TrackedUser.traits as a v0 stand-in. Document in CLAUDE.md and revisit when feature 10 (reply-handling) lands."
  - "Embeddings client wiring: claude-draft.service must compute a query embedding before calling KnowledgeRagService.queryTopK. The knowledge-base module's barrel exports KnowledgeRagService but may not export an OpenAI embeddings adapter — risk of duplicating ada-002 logic. Mitigation: add a thin embeddings adapter inside ai-engine OR extend the knowledge-base barrel (preferred — discuss before duplicating)."
  - "Frequency-preset gate computes 'last_draft_at' via Prisma — needs an index on Draft(tracked_user_id, created_at). Already in the proposed schema, but missing it would cause O(N) scans at scale."
  - "Quiet-hours math is timezone-sensitive; midnight-wrapping windows (start>end, e.g. 22→08) require careful Luxon handling. Single source of truth: a helper inside draft-orchestrator that round-trips through DateTime.fromObject({hour, minute}, {zone: project.timezone})."
  - "Anthropic prompt-cache hit rate depends on byte-stable prefix — any whitespace/order drift in productFacts kills caching. Tests assert byte-identical prefix for identical inputs."
  - "8 trigger-rule matchers in one task (trigger-rules-engine) is wide; if any single matcher proves complex (especially trial_urgency, which depends on a 'trial_expiring' inference from events), the task may need to split. Mitigation: keep matchers simple and pure; defer event-derived projections to a small helper."

assumptions:
  - "Setting model does not yet exist; this feature owns its creation (research-output.yaml lists Setting under domain_model with 'frequency_preset' as one of its fields, but the current schema.prisma has no Setting model)."
  - "Draft and TriggerRuleRun models do not yet exist; this feature creates them."
  - "FrequencyPreset and DraftStatus shared Zod enums exist (verified at packages/shared/src/types/draft.ts) — Prisma enums mirror them by hand."
  - "TrackedUser.manuallyDisabled field is added in this feature's migration, since the do-not-send gate requires it (REQ-042 rule 5)."
  - "Reply / Suppression tables ship in feature 10 (reply-handling); negative-reply detection and user-asked-for-human in v0 read from TrackedUser.traits (jsonb) as a stand-in. Documented in module CLAUDE.md."
  - "Email-content competitor list is hardcoded as a small constant for MVP; a per-project competitorList Setting field is deferred."
  - "Embedding generation for the RAG query uses the OpenAI ada-002 client already set up by the knowledge-base module. If not exported via the barrel, a thin adapter is added; ada-002 logic is NOT duplicated."
  - "BullMQ repeatable jobs (per resolved_questions in research-output.yaml) is the chosen scheduler. @nestjs/schedule is NOT used."
  - "Drafts persisted with status=pending are consumed by feature 07 (draft-queue + deadline cron); this feature does NOT implement the deadline auto-send cron."
  - "Hallucination-log table (EmailSendLog with prompt + retrieved_chunks + reasoning + confidence per REQ-101) is owned by feature 09 (email-sending). This feature stores reasoning + confidence directly on Draft so feature 09 has them when the draft is sent."

coverage:
  - requirement_id: "SC-1"
    text: "Hourly cron evaluates all 8 trigger rules per project; matched users generate drafts (closes REQ-040)."
    covered_by: [trigger-rules-engine, ai-engine-module-and-orchestrator]
  - requirement_id: "SC-2"
    text: "Three FrequencyPreset values gate rule eligibility per project setting (closes REQ-041)."
    covered_by: [schema-and-shared-types, trigger-rules-engine]
  - requirement_id: "SC-3"
    text: "Do-not-send gate (5 rules ALL must pass; fail-closed) (closes REQ-042)."
    covered_by: [trigger-rules-engine, ai-engine-module-and-orchestrator]
  - requirement_id: "SC-4"
    text: "Claude Messages API called with prompt caching for system prompt + top-5 KB chunks; response parsed via Zod (closes REQ-046, REQ-047)."
    covered_by: [claude-draft-generator, schema-and-shared-types]
  - requirement_id: "SC-5"
    text: "Content constraints enforced as prompt instructions AND post-generation validator (closes REQ-044, REQ-045)."
    covered_by: [claude-draft-generator, content-validator-and-escalation-tagger]
  - requirement_id: "SC-6"
    text: "Escalation rule tags draft status=escalated when confidence<0.7, topic not in KB, negative-reply, paid→cancelled, or user asked for human (closes REQ-046)."
    covered_by: [content-validator-and-escalation-tagger, ai-engine-module-and-orchestrator]
  - requirement_id: "SC-7"
    text: "TriggerRuleRun row written for every cron tick with scheduled|completed|failed and emitted draft count."
    covered_by: [schema-and-shared-types, trigger-rules-engine]
  - requirement_id: "SC-8"
    text: "Draft persisted with project_id, tracked_user_id, trigger_rule, status=pending, deadline_at (now + Setting.deadline_hours, respecting quiet hours)."
    covered_by: [schema-and-shared-types, ai-engine-module-and-orchestrator]
  - requirement_id: "REQ-040"
    text: "Trigger-rule engine evaluated hourly; 8 rules: Welcome, Stuck onboarding, Activation nudge, Conversion push, Trial urgency, Re-engagement, Payment failed, Win-back."
    covered_by: [trigger-rules-engine, ai-engine-module-and-orchestrator]
  - requirement_id: "REQ-041"
    text: "Three frequency presets (Lite / Balanced / Aggressive) with weekly + interval limits."
    covered_by: [schema-and-shared-types, trigger-rules-engine]
  - requirement_id: "REQ-042"
    text: "Do-not-send rules — all must pass (5 conditions, fail-closed)."
    covered_by: [trigger-rules-engine, ai-engine-module-and-orchestrator]
  - requirement_id: "REQ-043"
    text: "Kill switch: per-user disable, automatic disable on stop/unsubscribe/negative reply, global pause."
    covered_by: [schema-and-shared-types, trigger-rules-engine]
  - requirement_id: "REQ-044"
    text: "Draft constraints: ≤150 words body, one CTA, subject ≤50 chars, no invented features, no competitors, no fake urgency, never self-identify as AI."
    covered_by: [schema-and-shared-types, claude-draft-generator, content-validator-and-escalation-tagger]
  - requirement_id: "REQ-045"
    text: "Default to short, human-sounding messages."
    covered_by: [claude-draft-generator]
  - requirement_id: "REQ-046"
    text: "Escalate to human (5 conditions): question/complaint, negative sentiment, paid→cancelled, asked for human, confidence<0.7, topic not in KB."
    covered_by: [content-validator-and-escalation-tagger, ai-engine-module-and-orchestrator]
  - requirement_id: "REQ-047"
    text: "LLM draft output is structured JSON with subject/body_html/body_text/cta_url/cta_text/reasoning/confidence/escalate_to_human/escalation_reason."
    covered_by: [schema-and-shared-types, claude-draft-generator]

lint_commands:
  - "pnpm --filter @ai-revenue-manager/api lint"
  - "pnpm --filter @ai-revenue-manager/api check-types"

test_commands:
  - "pnpm --filter @ai-revenue-manager/api test"

test_coverage_pct: 1.0
```
