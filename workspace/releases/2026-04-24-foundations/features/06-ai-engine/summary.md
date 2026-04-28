# Summary — feature 06-ai-engine

**Title:** AI Decision Engine (hourly trigger rules, grounded Claude draft generation, escalation)
**Release:** 2026-04-24-foundations
**Started:** 2026-04-28T06:00:10Z
**Completed:** 2026-04-28T09:02:02Z
**Worktree branch:** `feature/06-ai-engine`
**branch_point:** `0beba7d85e5f19ccd29d269dc9a8129748d20c84`

## Goal

Ship the brain of the Revenue Manager: hourly cron evaluating 8 trigger rules, three frequency presets gating eligibility, the 5-rule do-not-send gate (fail-closed), Claude Messages API with prompt caching for system + KB top-5, strict Zod-validated structured output, content constraints enforced as both prompt instructions and post-generation validators, and an escalation tagger. Outputs `Draft` rows in `pending` status (or `escalated`) — feature 07 owns the queue UI and deadline cron.

## Success criteria — all passed

| # | Criterion | Status |
|---|---|---|
| 1 | Hourly cron evaluates all 8 trigger rules per project (REQ-040) | passed |
| 2 | Three FrequencyPreset values gate rule eligibility (REQ-041) | passed |
| 3 | Do-not-send gate (5 rules ALL must pass; fail-closed) (REQ-042) | passed |
| 4 | Claude Messages API with prompt caching + Zod-parsed structured output (REQ-046, REQ-047) | passed |
| 5 | Content constraints enforced as prompt + post-generation validator (REQ-044, REQ-045) | passed |
| 6 | Escalation tagger (6 signals, precedence) (REQ-046) | passed |
| 7 | TriggerRuleRun row per cron tick (scheduled / completed / failed + draftsEmitted) | passed |
| 8 | Draft persisted with project_id, tracked_user_id, trigger_rule, status=pending, deadline_at (Setting.deadline_hours; quiet-hours pushback) | passed |

## Business rules — all enforced

- Do-not-send gate (5 conditions, fail-closed) — `app_layer_service` (do-not-send.gate.ts)
- Escalate-to-human (6 signals, precedence) — `app_layer_service` (escalation-tagger.ts)
- Draft body ≤150w / subject ≤50ch / one CTA / no competitors / no fake urgency / no AI self-id — `prompt_constraint + post_generation_validator` (system-prompt.ts + content-validator.ts)

## Tasks completed (5/5)

| # | Task | Worktree commit |
|---|---|---|
| 1 | schema-and-shared-types | `8a2a036` |
| 2 | trigger-rules-engine | `c147101` |
| 3 | claude-draft-generator | `1bd9e5d` |
| 4 | content-validator-and-escalation-tagger | `55bb7c1` |
| 5 | ai-engine-module-and-orchestrator | `4ebce69` (amended at hook gate) |

## Files changed

69 files (in `branch_point..HEAD`). Major additions:

- **Prisma**: `Setting`, `Draft`, `TriggerRuleRun` models + `FrequencyPreset` / `TriggerRule` / `TriggerRuleRunStatus` / `DraftStatus` enums + `TrackedUser.manuallyDisabled`. Migration `0007_ai_engine_schema`.
- **Shared package**: `LlmDraftOutputSchema` (Zod) + `bodyTextWordCount` helper, `TriggerRule` Zod enum. 5 new env vars wired through `env.ts` + `.env.example`.
- **AI-engine module**: 32 source files under `services/api/src/modules/ai-engine/` covering trigger engine (scheduler, processor, evaluator, 8 rule matchers, do-not-send gate, frequency-preset gate, constants, barrel), Claude generator (system prompt, dynamic user prompt, service, error class, anthropic provider, embedding adapter), validators (content validator, escalation tagger, term lists, word-count re-export, barrel), orchestrator (draft-orchestrator service, ai-engine module, quiet-hours helper, competitors stub, module CLAUDE.md, barrel index).
- **App wiring**: `services/api/src/app.module.ts` imports `AiEngineModule`.

## Verification

- `pnpm --filter @ai-revenue-manager/api lint` → exit 0
- `pnpm --filter @ai-revenue-manager/api check-types` → exit 0
- `pnpm --filter @ai-revenue-manager/api test` → 349 passed / 349 total across 48 suites
- Hook gate (Phase 4) passed via `git commit --amend --no-edit` with hooks enabled — exit 0

## Decisions / v0 stand-ins

- **Pause semantics**: handled via `Project.status` enum (`active` / `paused_manual` / `paused_bounce` / `paused_spam`), NOT a `Setting.is_paused` field. Plan called for `is_paused` on Setting; task 1 chose ProjectStatus to match domain_model in research-output.yaml. Cleaner single source of truth.
- **TriggerRule enum value names** differ from plan: `onboarding_stall` (was `stuck_onboarding`), `feature_highlight` (was `conversion_push`), `at_risk_winback` + `churned_reactivation` (split from `re_engagement` + `win_back`), `trial_expiring` (was `trial_urgency`), `upsell_ready` (was `payment_failed` — v0 stand-in until subscriptions ship). File names use plan terms.
- **Negative-reply detection** reads `TrackedUser.traits.last_reply_sentiment` until feature 10 (reply-handling) ships the Reply table.
- **User-asked-for-human** reads `TrackedUser.traits.asked_for_human` until reply parsing exists.
- **Competitor list** is an empty constant in v0 (`competitors.ts`); per-project Setting field deferred.
- **Embedding adapter** is a thin local wrapper at `services/api/src/modules/ai-engine/embedding.adapter.ts` (the knowledge-base barrel does not export the OpenAI client). No ada-002 logic duplicated — same call shape as KB.
- **DraftOrchestrator seam**: `AI_ENGINE_DRAFT_ORCHESTRATOR` injection token (declared in `trigger-engine.constants.ts`) defaulted to `NoOpDraftOrchestrator`; `AiEngineModule` rebinds it to the real `DraftOrchestrator` so trigger-rules.processor invokes the real pipeline.

## Downstream

- Feature 07 (draft-queue) consumes `Draft` rows with `status='pending'` via the deadline cron.
- Feature 09 (email-sending) reads `Draft.reasoning` + `Draft.confidence` for the hallucination log.
- Feature 10 (reply-handling) will replace the trait-based negative-reply / asked-for-human stand-ins with reads from the Reply table.
