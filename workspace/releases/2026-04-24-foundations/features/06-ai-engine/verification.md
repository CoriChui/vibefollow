# Verification — feature 06-ai-engine

**Verified at:** 2026-04-28T08:56:44Z
**Verify model:** haiku
**Worktree HEAD at verify:** 4ebce69 (after Phase 4 hook-gate amend)
**branch_point:** 0beba7d85e5f19ccd29d269dc9a8129748d20c84

```yaml
passed: true

results:
  - criterion: "Hourly cron evaluates all 8 trigger rules per project; matched users generate drafts (closes REQ-040)."
    passed: true
    evidence: |
      TriggerRulesScheduler (services/api/src/modules/ai-engine/trigger-engine/trigger-rules.scheduler.ts)
      reads AI_ENGINE_HOURLY_CRON, schedules via BullMQ. TriggerRulesProcessor iterates all
      Project.status='active' rows. TriggerEvaluator iterates the TRIGGER_RULES constant
      (rules/index.ts) which exports all 8 matchers (welcome, onboarding_stall, activation_nudge,
      feature_highlight, trial_expiring, at_risk_winback, upsell_ready, churned_reactivation —
      schema-enum names; plan-named files).

  - criterion: "Three FrequencyPreset values gate rule eligibility per project setting (closes REQ-041)."
    passed: true
    evidence: |
      Prisma Setting.frequencyPreset (FrequencyPreset enum) drives PRESET_RULES in
      trigger-engine/frequency-preset.gate.ts: lite ≤1/7d 5d-min, balanced ≤2/7d 48h-min,
      aggressive ≤4/7d 24h-min. Applied per matched user in TriggerEvaluator.

  - criterion: "Do-not-send gate (ALL must pass): user not converted AND not unsubscribed AND not negatively-replied AND last active >=4h ago AND not manually disabled — fail-closed (closes REQ-042)."
    passed: true
    evidence: |
      trigger-engine/do-not-send.gate.ts implements all 5 rules with AND logic and a try/catch
      that returns {pass:false, reason:'gate_error'} on prisma errors (fail-closed). Applied
      in TriggerEvaluator and defensively re-applied in DraftOrchestrator.run() before LLM call.

  - criterion: "Claude Messages API called with prompt caching for system prompt + top-5 KB chunks; response parsed via Zod (closes REQ-046, REQ-047)."
    passed: true
    evidence: |
      ClaudeDraftService (services/api/src/modules/ai-engine/claude-draft.service.ts) builds
      cacheable prefix via buildPromptCachePrefix (knowledge-base) with SYSTEM_INSTRUCTION +
      sorted top-K (KB_RAG_TOP_K, default 5) chunks. Anthropic.messages.create called with
      system: [{text, cache_control: {type: 'ephemeral'}}]. Response parsed via
      LlmDraftOutputSchema (Zod) — DraftGenerationError thrown on INVALID_JSON / SCHEMA_MISMATCH / API_ERROR.

  - criterion: "Content constraints enforced both as prompt instructions AND post-generation validator (closes REQ-044, REQ-045)."
    passed: true
    evidence: |
      Prompt rules in prompts/system-prompt.ts (literals 'never identify yourself as AI',
      'no fake urgency', 'never invent features', 'one CTA'). Runtime validator in
      validators/content-validator.ts: subject ≤50, body ≤150 words (bodyTextWordCount),
      single CTA, no FAKE_URGENCY_TERMS, no AI_SELF_ID_TERMS, no competitor mentions
      (case-insensitive). On violation, DraftOrchestrator rejects (no Draft row).

  - criterion: "Escalation rule tags draft status=escalated when confidence<0.7, topic not in KB, negative-reply history, paid→cancelled, or user asked for human (closes REQ-046)."
    passed: true
    evidence: |
      validators/escalation-tagger.ts implements 6-signal precedence: model_self_escalated →
      low_confidence (<0.7, threshold from env) → topic_not_in_kb (top RAG score <0.4) →
      negative_reply_history → churn_signal (paid_to_cancelled) → user_asked_for_human.
      DraftOrchestrator persists Draft.status='escalated' + escalation_reason when escalate=true.

  - criterion: "TriggerRuleRun row written for every cron tick with scheduled|completed|failed state and emitted draft count."
    passed: true
    evidence: |
      Prisma TriggerRuleRun (status enum scheduled|completed|failed, draftsEmitted Int).
      TriggerRulesProcessor creates row with status='scheduled' on entry, transitions to
      'completed' (with draftsEmitted from evaluator return) or 'failed' (with errorMessage)
      per project per tick.

  - criterion: "Draft is persisted with project_id, tracked_user_id, trigger_rule, status=pending, deadline_at (now + Setting.deadline_hours, respecting quiet hours)."
    passed: true
    evidence: |
      Prisma Draft has all required fields (projectId, trackedUserId, triggerRule,
      status DraftStatus, deadlineAt TIMESTAMPTZ). DraftOrchestrator.run() computes
      deadline = now + Setting.deadlineHours, then pushOutOfQuietHours
      (services/api/src/modules/ai-engine/quiet-hours.ts; pure function, midnight-wrapping
      windows handled, all Luxon, returns UTC instant). Draft row persisted with
      status = escalation.escalate ? 'escalated' : 'pending'.

rule_results:
  - rule: "Do-not-send gate (ALL must pass): user not converted AND not unsubscribed AND not negatively-replied AND last active >=4h ago AND not manually disabled."
    enforced: true
    evidence: "trigger-engine/do-not-send.gate.ts — AND logic across 5 conditions, fail-closed on prisma error."
    method: app_layer_service

  - rule: "Escalate-to-human (flag, don't send): negative-sentiment reply, paid→cancelled, user asked for human, confidence<0.7, topic not in KB."
    enforced: true
    evidence: "validators/escalation-tagger.ts tags Draft.status='escalated' with escalation_reason; Draft persisted by DraftOrchestrator."
    method: app_layer_service

  - rule: "Draft body ≤ 150 words, one CTA, subject < 50 chars, never invent features not in KB, never mention competitors, no fake urgency, never self-identify as AI."
    enforced: true
    evidence: "Prompt: prompts/system-prompt.ts. Runtime: validators/content-validator.ts (rejects on violation; no Draft row written)."
    method: prompt_constraint + post_generation_validator
```

## Test evidence

- `pnpm --filter @ai-revenue-manager/api lint` → exit 0
- `pnpm --filter @ai-revenue-manager/api check-types` → exit 0
- `pnpm --filter @ai-revenue-manager/api test` → 349 passed / 349 total across 48 suites

## Files verified

69 files (`git diff --name-only 0beba7d..HEAD`) — all exist and non-empty.
