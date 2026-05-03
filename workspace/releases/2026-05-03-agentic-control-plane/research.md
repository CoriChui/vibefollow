# Release Research — 2026-05-03-agentic-control-plane

Generated: 2026-05-04 by YOLO research agent (opus). Source-of-truth structured output: `research-output.yaml`. This document is the human-readable rendering for `/release start` approval and downstream `/feature plan` reuse.

## Confidence Summary

HIGH for the codebase audit (every claim is grounded in a file path I read directly) and for the integration_map (the seams I describe — JWT guard, ApiKey key_type extension, BullMQ queue registration, Draft.templateId nullable FK, EmailRenderer template-aware swap — are all visible patterns the codebase already follows).
HIGH for the trigger-rule cron loop, draft-orchestrator, send-orchestrator, and reply-handling pipeline analyses — these are the load-bearing systems the new release will wrap and they are well-covered by existing CLAUDE.md notes plus my reads.
MEDIUM for cross-cutting frontend gaps (no zustand, no React Query, no SSE today, only a Dialog primitive — Sheet/Slide-over, Cmd+K, EventSource hook, and chat-context React provider are all greenfield). The deep reviews assume these primitives implicitly without flagging that nothing exists yet.
MEDIUM for cross-source contradictions between the deep reviews and the schema feature-01 already drafted (the data-model report names are not exactly what 01-feature.yaml ships — most notably ChatBudget vs no ChatBudget, AgentActionStatus enum values, partial unique on Template.isDefault).
LOW only for whether MJML compile + Outlook snapshot CI fits the existing Jest/Vitest test infrastructure cleanly — the MVP route avoids this risk by using Vitest snapshot tests + a server-only golden-HTML compare, which I did not verify against any prior MJML use (there is none in the repo).

## Findings

## 1. The codebase is a clean transactional draft pipeline with no agent-shaped primitives

Every architectural assumption the deep reviews make about *new* surfaces (chat, MCP, templates, brand profile, audiences, sequences) is greenfield. Concretely, my searches across `services/`, `packages/`, and `apps/web/src/` returned **zero hits** for: `@modelcontextprotocol`, `ChatSession|ChatMessage|chat_session`, `mjml`, `@Sse|EventSource`. The five deep reviews and the eleven feature.yaml files are mutually consistent; the question is only whether the existing seams accept them cleanly. They do.

## 2. Schema baseline (the feature-01 migration substrate)

Current `services/api/prisma/schema.prisma` (568 lines) defines: Founder (table `users`), Project, ApiKey, TrackedUser (with `planName/planInterval/planMrr/planChangedAt` denormalisation already shipped — the lifecycle-stages refinement just-merged release supplies these), Event, KeyAction, KnowledgeSource, KnowledgeChunk (with `Unsupported("vector(1536)")` + a hand-managed HNSW index), ProductFacts, Setting, Domain, Draft, DraftEditAudit, TriggerRuleRun, EmailSendLog, Suppression, MonthlyUsage, Reply. Enums include `LifecycleStage` (10 values incl. `trial/past_due/cancelled`), `TriggerRule` (8 values), `DraftStatus`, `FrequencyPreset`, `ApiKeyStatus`, `ProjectStatus`, `DomainStatus`, `ReplyTone`, `ReplyState`. Prisma 6, ESM-only, all `@@map` snake_case. Migrations live under `services/api/prisma/migrations/` numbered `0001_init` through `0013_email_domains_and_drop_smtp` plus two timestamped (`20260501194222_kb_document_source_tracking`, `20260503172746_lifecycle_stages_and_plan_denorm`).

**Implication for feature 01:** the migration must be additive. None of the deep-review-proposed models (BrandProfile, Template, TemplateVersion, TriggerRuleConfig, ChatSession, ChatMessage, ChatBudget, AgentAction, Audience, Sequence, SequenceStep, SequenceEnrollment) collide with any existing table. The only existing fields they touch are: a new nullable `Draft.templateId` FK (no rename, no migration of `body_html`), a new nullable `Draft.sequenceEnrollmentId` (audit linkage, optional), and a `Setting` left untouched. Every `Project` and `Founder` relation list grows by one or two entries — purely additive.

**Naming conventions to follow** (from existing schema): `@@map("snake_case")` table names; `@map("snake_case")` column names; UUIDv4 PK via `@default(dbgenerated("gen_random_uuid()")) @db.Uuid`; `@db.Timestamptz` for every datetime; `@db.Citext` for case-insensitive emails; enum names `lower_snake_case` mapped to snake_case via `@@map`. The feature-01 yaml correctly anticipates this.

## 3. NestJS module conventions and the chat/MCP/templates/triggers landing zone

All eleven existing modules under `services/api/src/modules/` follow an identical pattern: `<name>.module.ts`, `<name>.controller.ts`, `<name>.service.ts`, `dto/`, optional `<name>.e2e-spec.ts` and `*.spec.ts`. Heavier modules (`ai-engine`, `knowledge-base`, `email-sending`, `reply-handling`) add internal subdirectories (`prompts/`, `extractors/`, `embeddings/`, `rag/`, `trigger-engine/`, `unsubscribe/`, `suppression/`, `hallucination-log/`). Barrel files `index.ts` are used in `ai-engine` and `knowledge-base`; their CLAUDE.md files mandate "import from the barrel only — never from sub-paths."

**Where the new modules will plug in:**
- `services/api/src/modules/chat/` — feature 03+05+08+10 (chat orchestration, SSE, tool registry executor for in-process)
- `services/api/src/modules/templates/` — feature 06+07+08 (BrandProfile capture, MJML compile, slot generation, refinement audit)
- `services/api/src/modules/triggers/` (or extend `ai-engine/trigger-engine/`) — feature 09 (TriggerRuleConfig CRUD + predicate compiler)
- `services/api/src/modules/audiences/` and `services/api/src/modules/sequences/` — feature 11
- `services/mcp/` (NEW standalone NestJS app) — feature 04
- `packages/mcp-tools/` (NEW workspace package) — feature 02

All new modules must be added to `services/api/src/app.module.ts` (line 30-62 today) and follow the global `JwtAuthGuard` + global `EnvelopeInterceptor` + `HttpErrorFilter` pipeline. The `apps/web/src/app.tsx` router (createBrowserRouter, line 49) will need new routes only for `templates.tsx` (feature 07) and possibly an `audiences.tsx`/`sequences.tsx` (feature 11). Chat is intentionally not a route — it's a global slide-over per feature 03.

## 4. JWT/auth seam — clean, single-tier, ready for chat in-process executor

`JwtStrategy` (`services/api/src/modules/auth/strategies/jwt.strategy.ts`) extracts JWT from `Authorization: Bearer` OR cookie `arm_session`, looks up the Founder by `payload.sub`, returns `FounderWithoutPassword` (passwordHash stripped). `JwtAuthGuard` is registered globally as `APP_GUARD` in `app.module.ts:67-70`; routes opt out via `@Public()` decorator. Founder is injected via `@CurrentFounder()` param decorator. **For chat tool execution:** the chat controller will receive the same `FounderWithoutPassword`, attach `founderId + projectId` to the `ChatToolContext`, and tool handlers will call existing services that already filter `WHERE projectId = ?` (the ProjectsService.getOwned pattern, see `projects.service.ts:35-43`). No new "agent service account" needed — exactly as the chatbot deep review prescribes.

**For MCP server:** the `ApiKey` table needs `keyType` (currently no such column), `scopes`, and `lastUsedAt`. The existing `ApiKeyService.resolveByPlaintext` (`api-key.service.ts:82-97`) is a drop-in for MCP auth — it returns `{apiKey, project}`, projects are checked for `status==='active'` (see `ApiKeyGuard:39-49`). Extending the schema with `keyType ENUM('ingest','mcp')` + `scopes TEXT[]` is a single migration; the existing endpoint shape `/projects/:projectId/api-keys` can host MCP-key issuance via a `?type=mcp` query param OR a sibling controller `/projects/:projectId/mcp-keys` (cleaner — recommended).

**Plaintext key prefix gotcha:** the existing `ApiKeyGuard:24-27` enforces `plaintext.startsWith('sk_')`. MCP keys must use a different prefix (the deep review proposes `AF_MCP_`); the guard logic therefore needs to branch on prefix to prevent ingest keys from masquerading as MCP keys and vice versa. Feature 04 must update `api-key-generator.ts` to mint prefix-aware keys and update `ApiKeyGuard` to reject MCP keys at the ingest endpoint.

## 5. Trigger-rule code today — the feature-09 wrapper substrate

Eight trigger-rule matchers live as TS functions at `services/api/src/modules/ai-engine/trigger-engine/rules/{welcome,stuck-onboarding,activation-nudge,conversion-push,trial-urgency,re-engagement,payment-failed,win-back}.rule.ts`. Each is a pure async function `(projectId, prisma) => Promise<RuleMatch[]>` with a Prisma `findMany` query that encodes the predicate. They are registered in priority order in `rules/index.ts:48-57` as a const array of `{name: TriggerRule, matcher: RuleMatcher}`.

`TriggerEvaluator.evaluateProject` (`trigger.evaluator.ts:30-116`) iterates the array, applies `doNotSendGate` then `frequencyPresetGate`, and returns survivors. `TriggerRulesProcessor` (a BullMQ worker, `trigger-rules.processor.ts:29-126`) consumes jobs from the `trigger-rules` queue, calls `evaluateProject(projectId)` per active project, and forwards each survivor to `DraftOrchestrator.run()`. The cron is set in `trigger-rules.scheduler.ts` from `AI_ENGINE_HOURLY_CRON` env (default `0 * * * *`).

**Feature 09 wrap path:** the matcher signature stays — but instead of being imported from `rules/index.ts`, the array becomes derived from `TriggerRuleConfig` rows (`SELECT * WHERE projectId = ? AND enabled = true ORDER BY priority`). Each row's `kind` (enum mirroring the existing `TriggerRule` enum + a new `custom_segment` value) keys into a strategy registry — implementation almost identical to current TS, but the predicate parameters (e.g., `stallHours: 48` from `stuck-onboarding.rule`) are read from `predicateJson` rather than hardcoded constants. The 8 existing rules become seed data per project. The `TriggerRule` Prisma enum stays in place because `Draft.triggerRule` references it; a parallel `TriggerRuleKind` enum on `TriggerRuleConfig` mirrors it plus `custom_segment`.

## 6. Email-send pipeline — the feature-07 templateId seam

`EmailRendererService.render()` (`email-sending/email-renderer.service.ts:114-188`) reads `draft.bodyHtml` and `draft.bodyText` directly. `SendOrchestrator.sendDraft` (`send-orchestrator.service.ts:84-232`) loads draft → renders → opens transaction (creates EmailSendLog **before** flipping draft.status, then runs network send, with compensation rollback on failure) → returns messageId. The renderer never touches templates today.

**Feature 07 plug-in point:** `EmailRendererService.render()` is the single place that currently turns a draft into an MJML-equivalent. Two paths possible:
1. (Cleanest) Introduce a `TemplateRendererService` injected before `EmailRendererService`. When `draft.templateId` is non-null, the orchestrator calls `templateRenderer.compile(draft.templateId, draft.templateSlots)` → returns inline-CSS HTML, then `EmailRendererService.render` receives the compiled HTML via a renamed `bodyHtml` argument.
2. (More invasive) Pass `templateId` into the renderer; renderer fetches Template + BrandProfile, compiles MJML inline. This couples renderer to MJML — not recommended.

Path 1 keeps `EmailRendererService` doing only unsubscribe-footer + RFC 8058 headers (which it does well today). The compensation transaction in `SendOrchestrator:200-216` already protects against MJML compile errors causing partial sends — no new compensation logic needed.

**Critical invariant to preserve:** the renderer currently throws `EmailRendererError` *before* any transaction opens if `unsubscribeUrl` builder fails. The MJML compile must fail-fast in the same shape — throw a `TemplateCompileError` before the orchestrator opens its transaction. The existing FAIL-CLOSED comment block (renderer.ts:11-14) is the contract to mirror.

**Backfill seed for feature 01:** the feature-01 success_criteria already mandate seeding "one default `plain` template per existing project." This is correct because the moment feature 07 makes `draft.templateId` non-null for new drafts, the renderer needs *some* template to fall back to for legacy drafts — without a backfill, historical drafts can't be re-rendered for testing. The seed should also create a placeholder `BrandProfile` per project (with default tokens) so per-project FK constraints from `Template.brandProfileId` (if added — the data-model report proposes this) don't break.

## 7. Frontend — chat slide-over is greenfield, but the primitives compose easily

No `zustand`, no React Query, no SSE/EventSource, no Cmd+K hotkey infrastructure exists today. `apps/web/package.json` lists `@radix-ui/react-{dialog,dropdown-menu,label,select,slot}` — **no Sheet, no Tabs, no Tooltip, no Toast.** Live updates are exclusively `setInterval` polling (queue: 10s, DNS: 30s — see `apps/web/CLAUDE.md`). The shadcn Dialog primitive (`apps/web/src/components/ui/dialog.tsx`) IS installed and is the only modal pattern in use.

**Feature 03 implications:**
- `Sheet` (slide-over) is missing — feature 03 must install `@radix-ui/react-dialog` Sheet variant or hand-roll one (the chat panel could reuse Dialog with a custom translate-x animation; Radix Dialog supports it via `data-state` selectors which the existing `dialog.tsx:19-25` already wires up).
- Cmd+K listener has zero precedent — feature 03 introduces a global keyboard hook, likely in `apps/web/src/components/dashboard-layout.tsx` (181 lines today, no chat affordance). The `dashboard-layout.tsx` outlet wraps every `/projects/*` route; the chat launcher must be added there as a sibling to the sidebar.
- SSE consumption: native `EventSource` is fine in browser — no library needed. A `useChatStream(sessionId)` hook returning `{events, sendMessage, isStreaming}` is a clean shape and parallels the existing `use-wizard-state.ts` hook idiom.
- `useChatContext()` registry: this is a new React context provider that every page calls in a `useEffect` to register what it's currently showing. Since there's no global state library, a small `ChatContextProvider` at the `App` root with `useState<ChatContextValue>` + a setter passed down via context is the lightest option. The deep review's React-context approach (chatbot-architecture-plan.md §1) maps cleanly.
- **Date utility imports must continue to flow through `apps/web/src/lib/date-utils.ts`** — Luxon-only, never `new Date(string)`.

**Auth integration on the SSE stream:** the chat SSE endpoint must accept the JWT from cookie OR Authorization header. NestJS's `@Sse()` decorator wraps the response to send `text/event-stream`, but the `JwtAuthGuard` runs first because it's `APP_GUARD`. EventSource cannot send custom headers from the browser — so the cookie-auth path (`arm_session`) is the realistic transport. The cookie is already same-site, secure, and JWT-encoded. ConfigCheck: cookie name is `arm_session` (jwt.strategy.ts:23). Feature 03 must verify CORS `credentials: true` covers the SSE endpoint (it does per `main.ts:21-24`).

## 8. Job/queue infrastructure — BullMQ is in place; queues need adding

BullMQ + ioredis is fully wired (`@nestjs/bullmq` 11.0, `bullmq` 5.0). The global `QueuesModule` (`queues/queues.module.ts:9-24`) registers all queues from `ALL_QUEUES` constant in `queue-names.ts`. Currently five queues: `Ingest`, `TriggerRules`, `DraftsDeadline`, `Lifecycle`, `MonthlyUsage`. Each has a `Processor` class and (where cron-driven) a `Scheduler` class registered in `OnModuleInit` that adds a repeatable job via BullMQ's `repeat: { pattern: ..., tz: 'UTC' }`.

**New queues to add:**
- `Chat-Summarize` — feature 03 (background summariser worker compresses old messages into ChatSession.summarySoFar)
- `Brand-Capture` — feature 06 (async DOM/screenshot/voice extraction after onboarding step 2)
- `Audience-Recount` — feature 11 (refresh `Audience.cachedCount`)
- `Sequence-Step` — feature 11 (replaces / parallels TriggerRules cron, ticks SequenceEnrollment.nextSendAt)

The pattern is well-established — adding each queue is one entry to `QueueName` enum, one `Processor` class, one `Scheduler` class (if cron) — about 50–80 LOC each.

## 9. Audit-log primitive — DraftEditAudit is the closest precedent

`DraftEditAudit` (`schema.prisma:419-431`) records founder edits to drafts: `{draftId, founderId, changes: Json, createdAt}`, indexed `[draftId, createdAt]`. **There is no other audit/event log in the codebase.** No `event_log`, no `activity`, no MCP audit table. So the proposed `AgentAction` table (data-model-capability-gaps Gap 6) and the proposed `mcp_audit_log` table (mcp-server-design §7) are net-new. The two should be the same table — feature 01 should land a single `agent_actions` table that carries both in-app chat tool calls AND MCP tool calls (discriminated by `surface ENUM('in_app_chat','mcp_stdio')` and `apiKeyId` nullable). This avoids two near-identical tables and matches the cross-source decision "single shared tool registry" — the audit log should also be single-shared.

## 10. Test conventions

- **Backend:** Jest + ts-jest. Three configs: `jest.config.cjs` (unit, `*.spec.ts`), `jest-int.config.cjs` (integration with real Postgres, `*.int-spec.ts`), `jest-e2e.config.cjs` (`*.e2e-spec.ts`). Run via `pnpm --filter ./services/api test:int` etc. All tests run with `TZ=UTC` (per `apps/web/CLAUDE.md` and `services/api/CLAUDE.md`).
- **Frontend:** Vitest + jsdom + `@testing-library/react`. `process.env.TZ='UTC'` enforced in `vitest.setup.ts`.
- **Shared:** Vitest. SDK package: Vitest.
- **Total existing API tests:** ~611 per the feature-01 success criteria — this number is asserted as the no-regression bar for feature 01.

**For chat (feature 03):** the SSE handler is hard to e2e-test without a streaming HTTP test client. Supertest works for the POST endpoint; the SSE `@Sse()` endpoint should be tested via `supertest`'s raw text-stream consumption (NestJS docs example). Alternatively, the orchestrator can be unit-tested at the service level with Anthropic API mocked via `jest.mock('@anthropic-ai/sdk')` — the pattern is established (see `services/api/src/modules/knowledge-base/onboarding-import/claude-extraction.client.spec.ts`).

## 11. Cross-cutting concerns the deep reviews didn't fully cover

- **Reply-table linkage to AgentAction.** The reply-copilot feature (10) writes a Draft as the AI-suggested reply. That draft is born "human-in-the-loop only" — it must NOT auto-send (REQ-072). Today there is no `DraftStatus = 'pending_reply'`. Feature 10 either adds this enum value (migration), or repurposes `escalated` (semantically wrong — escalated means low confidence). Recommendation: add `pending_reply` to the `DraftStatus` enum in feature 01, so feature 10 doesn't need a follow-on migration.
- **Project-pause semantics around chat tools.** `Project.status` can be `paused_bounce|paused_spam|paused_manual` (see `lifecycle.service.ts` and trigger-rules.processor.ts:54-56 which only evaluates `status='active'` projects). The chat tool registry must respect this — pausing must block `pause_user/edit_draft/change_settings` write tools too, OR reads continue while writes degrade gracefully ("project is paused; I can show you data but not change anything"). The deep review (chatbot-architecture-plan §3) doesn't address this.
- **DKIM gate interaction with `af_send_test_email` MCP tool.** The current send pipeline lets test sends go through the trial subdomain even if DKIM is unverified (per repo-root CLAUDE.md autopilot rule). The MCP tool `af_send_test_email` (mcp-server-design §2) inherits this carve-out — but the MCP audit log MUST capture which path (verified-domain vs trial-subdomain) the send took, because the founder's Claude Desktop conversation is the only forum where they'll discover a misconfiguration. Feature 04's audit log columns should include `via: 'verified'|'trial'`.
- **ChatBudget enforcement crossing executors.** A founder using both Claude Desktop (MCP) and the in-app chatbot draws from one wallet. The feature-01 schema must put `ChatBudget` keyed on `(founderId)` (NOT `founderId + surface`) so MCP and in-app share the same monthly cap. The deep review chat-architecture §6 implies this but doesn't make it explicit; if feature 01 keys on `(founderId, surface)`, MCP could blow past the chat cap silently.
- **Idempotency for MCP tool calls.** MCP keys live forever in Claude Desktop's process; if Claude Desktop crashes mid-tool-call and replays, the same `af_approve_draft` could be called twice. The existing `IdempotencyModule` (`common/idempotency/`) is wired but only used by the ingest endpoint. Feature 04 should require an idempotency-key header on every write tool, leveraging this module.
- **Markitdown sidecar for brand capture (feature 06).** The deep review proposes Playwright + Claude vision in `services/markitdown/` — but `services/markitdown/` is a Python sidecar that today wraps the `markitdown` library for PDF/DOCX/HTML→Markdown. It does NOT include Playwright. Adding Playwright to the Python sidecar (heavy: requires Chromium binary, ~200MB image growth) is one option; the alternative is a separate `services/brand-capture/` Node sidecar with Playwright that talks back over HTTP. The intake README and the data-model report don't pick — recommendation in the suggestions section below.
- **Vibe→token translation table is server-side (template-strategy §5.1).** This is hand-tuned business logic. It must live in `services/api/src/modules/templates/vibe-translations.ts` — NOT in `packages/shared` (it's not a contract, and shared shouldn't host server-only constants).

## 12. Claims in the deep reviews that are now stale or need correction

- **Chatbot review §2 references a "feature 10"-era ChatBudget schema** with `messagesToday + messagesDayKey` to enforce daily caps. The feature-01 yaml's success criteria mention the table but don't enumerate columns; downstream `/feature plan` must align: monthly cap (`monthlyCapMicroUsd`, `yearMonth`, `spentMicroUsd`) + daily counter (`messagesToday`, `messagesDayKey`).
- **Data-model report §6 proposes `ChatSessionSurface ENUM('in_app','mcp_external')`** while the chatbot review §2 has no `surface` column. Reconciliation: feature 01 should add the `surface` enum because MCP sessions exist (feature 04 needs to write rows somewhere), and the chatbot UI just defaults to `in_app`.
- **Data-model report §6 enumerates `AgentActionStatus = pending_approval | approved | executed | failed | rolled_back`** while the feature-01 yaml says `pending | confirmed | executed | failed | rolled_back`. They're equivalent; feature 01 wins (it's the source of truth) — downstream `/feature plan` must use `confirmed` not `approved`.
- **MCP server design §3 says "extend `api_keys` with `key_type`"** — confirmed feasible since I read the schema (the column doesn't exist, no breaking-change), but the existing `ApiKeyService` resolveByPlaintext returns project ownership without scope checks. Feature 04 must add scope-checking middleware around tool dispatch.
- **Template strategy §1.4 fallback "founder-uploaded brand kit JSON"** is mentioned but no code path exists; feature 06 must decide whether to ship that fallback or treat capture failure as a hard requirement (defer to v1). Recommend the fallback path lands as a manual `PATCH /projects/:id/brand-profile` so chat ("set the accent color to #E8743C") and direct UI both work.
- **All five reports assume the AI engine prompt format is open to additional cacheable blocks** — confirmed: the existing `claude-draft.service.ts:116-122` uses a single cacheable system block. The chat orchestrator's two-block cacheable strategy is additive; the existing prompt-cache helper `buildPromptCachePrefix` (knowledge-base/prompt-cache-prefix.ts) is byte-stable and can be reused for the per-project KB excerpt slice in chat.

## Relevant Files

- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/prisma/schema.prisma`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/app.module.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/main.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/queues/queues.module.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/queues/queue-names.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/auth/auth.module.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/auth/strategies/jwt.strategy.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/auth/guards/jwt-auth.guard.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/auth/decorators/current-founder.decorator.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/api-keys/api-key.service.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/api-keys/api-key.controller.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/ingest/guards/api-key.guard.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/ai-engine/anthropic.provider.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/ai-engine/claude-draft.service.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/ai-engine/draft-orchestrator.service.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/ai-engine/trigger-engine/trigger.evaluator.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/ai-engine/trigger-engine/trigger-rules.processor.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/ai-engine/trigger-engine/trigger-rules.scheduler.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/ai-engine/trigger-engine/rules/index.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/ai-engine/trigger-engine/rules/welcome.rule.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/drafts/drafts.controller.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/email-sending/email-renderer.service.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/email-sending/send-orchestrator.service.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/knowledge-base/knowledge-base.service.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/knowledge-base/prompt-cache-prefix.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.service.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/knowledge-base/onboarding-import/homepage-pricing.fetcher.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/reply-handling/tone-analyser.service.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/reply-handling/replies.controller.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/projects/projects.service.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/tracked-users/tracked-users.service.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/settings/settings.module.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/common/redis/redis.module.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/common/rate-limit/rate-limit.module.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/CLAUDE.md`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/ai-engine/CLAUDE.md`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/drafts/CLAUDE.md`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/modules/knowledge-base/CLAUDE.md`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/api/src/queues/CLAUDE.md`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/markitdown/app/main.py`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/markitdown/Dockerfile`
- `/Users/konstantintsoy/Desktop/web/ai-followups/packages/shared/src/index.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/packages/shared/src/schemas/env.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/packages/shared/src/types/knowledge-base.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/packages/shared/CLAUDE.md`
- `/Users/konstantintsoy/Desktop/web/ai-followups/packages/sdk/src/index.ts`
- `/Users/konstantintsoy/Desktop/web/ai-followups/packages/sdk/package.json`
- `/Users/konstantintsoy/Desktop/web/ai-followups/apps/web/src/app.tsx`
- `/Users/konstantintsoy/Desktop/web/ai-followups/apps/web/src/components/dashboard-layout.tsx`
- `/Users/konstantintsoy/Desktop/web/ai-followups/apps/web/src/components/ui/dialog.tsx`
- `/Users/konstantintsoy/Desktop/web/ai-followups/apps/web/src/routes/projects/queue.tsx`
- `/Users/konstantintsoy/Desktop/web/ai-followups/apps/web/src/routes/projects/users.tsx`
- `/Users/konstantintsoy/Desktop/web/ai-followups/apps/web/src/routes/projects/reply-detail.tsx`
- `/Users/konstantintsoy/Desktop/web/ai-followups/apps/web/CLAUDE.md`
- `/Users/konstantintsoy/Desktop/web/ai-followups/apps/web/package.json`
- `/Users/konstantintsoy/Desktop/web/ai-followups/CLAUDE.md`
- `/Users/konstantintsoy/Desktop/web/ai-followups/workspace/releases/2026-05-03-agentic-control-plane/intake/agentic-control-plane-v1/README.md`
- `/Users/konstantintsoy/Desktop/web/ai-followups/workspace/releases/2026-05-03-agentic-control-plane/features/01-control-plane-schema/feature.yaml`
- `/Users/konstantintsoy/Desktop/web/ai-followups/workspace/releases/2026-05-03-agentic-control-plane/features/02-shared-tool-registry/feature.yaml`
- `/Users/konstantintsoy/Desktop/web/ai-followups/workspace/releases/2026-05-03-agentic-control-plane/features/03-chat-mvp-readonly/feature.yaml`
- `/Users/konstantintsoy/Desktop/web/ai-followups/workspace/releases/2026-05-03-agentic-control-plane/features/04-mcp-stdio-mvp/feature.yaml`

## Patterns

- All modules expose a barrel `index.ts` (ai-engine, knowledge-base) and CLAUDE.md docs forbid importing from sub-paths.
- Every controller is JWT-protected by default via global APP_GUARD JwtAuthGuard; opt-out with @Public(); resolves Founder via @CurrentFounder() decorator.
- Project ownership uniformly enforced by ProjectsService.getOwned(founderId, projectId) which 404s on missing/non-owner — chat tool handlers MUST call this before any service action (no privileged path).
- Snake_case in DB (@@map / @map), camelCase in Prisma client; UUIDv4 PKs via gen_random_uuid(); TIMESTAMPTZ for every datetime; @db.Citext for emails.
- BullMQ pattern: QueueName enum + Processor (WorkerHost) class with @Processor(QueueName.X, {concurrency: 1}) + Scheduler class with OnModuleInit registering repeatable cron via queue.add(jobName, {}, {repeat: {pattern, tz: 'UTC'}, jobId}).
- Cron jobs guard against re-entry via concurrency:1 on processor + jobId on scheduler (BullMQ deduplicates by jobId).
- All datetime arithmetic uses Luxon (DateTime.utc(), DateTime.fromISO with explicit zone). Never `new Date(string)` for scheduled sends. TZ=UTC enforced in test envs.
- Anthropic SDK integration: provider class wraps `new Anthropic({apiKey})`; service injects provider; messages.create with system: [{type:'text', text, cache_control:{type:'ephemeral'}}] for caching; tool-use via tools + tool_choice{type:'tool', name}.
- Hallucination logging is transactional: EmailSendLog row created in the SAME prisma.$transaction as draft.status flip — feature 05 (chat write tools) and feature 04 (MCP write tools) MUST mirror this for AgentAction.
- FAIL-CLOSED rendering: EmailRendererService throws BEFORE the orchestrator opens any DB transaction if unsubscribe URL fails. Feature 07 MJML compile must throw before the send transaction opens.
- Frontend live updates use setInterval polling (10s queue, 30s DNS); no React Query, no zustand, no SSE today.
- Frontend env: VITE_* only via parseWebEnv (apps/web/src/lib/env.ts); .env.local separate from services/api/.env; missing required var fails silently before React mounts.
- Shadcn-ui v2 components in apps/web/src/components/ui/ are vendored, not installed — Sheet/Tabs/Tooltip/Toast NOT present yet.
- Frontend route registration in apps/web/src/app.tsx is a single createBrowserRouter object; new routes go under the {path:'/projects', element:<DashboardLayout/>} children.
- API key prefix discrimination: ingest keys start with 'sk_' (enforced in ApiKeyGuard:24-27). MCP keys must use a different prefix (e.g. 'AF_MCP_') and the guard must reject foreign-prefix keys at each endpoint.
- ProductFacts + KnowledgeChunk both store rich JSON for the same project — BrandProfile is a third per-project record that should be siblings to these (one row per project, JSONB rawSnapshot for re-derivation).
- RAG retrieval is encapsulated in KnowledgeRagService.queryTopK(projectId, embedding, k) — chat's `af_search_kb` tool reuses this verbatim; no need for a parallel implementation.

## Intake Insights

- **deep-review-reports** — Five reports converge on the same 5 schema primitives (BrandProfile, Template, TriggerRuleConfig, ChatSession+ChatMessage+AgentAction, Audience+Sequence) — confirming feature 01's bundling. The ChatBudget table is on the chatbot report only and feature 01 yaml acknowledges it; align the daily-counter columns (messagesToday, messagesDayKey) explicitly in the migration.
  - applies_to: services/api/prisma/schema.prisma, workspace/releases/2026-05-03-agentic-control-plane/features/01-control-plane-schema/
- **chatbot-architecture-plan** — 11 SSE event types defined (text_delta, tool_use_start, tool_use_input_delta, tool_use_executing, tool_use_result, confirmation_required, model_switched, usage, error, done — plus one implicit). The frontend SSE consumer hook should be a discriminated union on `event.type` so adding new events later is a compile-time check.
  - applies_to: apps/web/src/components/chat/, services/api/src/modules/chat/
- **mcp-server-design** — Two-step destructive-action protocol uses Redis-stored confirmation tokens (60s, single-use, HMAC-signed). The existing RateLimitService already uses Redis for a similar token-bucket pattern — reuse REDIS_CLIENT injection token for ChatConfirmationStore.
  - applies_to: services/api/src/modules/chat/chat-confirmation-store.ts, services/api/src/common/redis/
- **template-generation-strategy** — Three-source brand capture (DOM via Playwright + screenshot vision via Claude + voice via Claude text). The Python markitdown sidecar does NOT have Playwright today — feature 06 must decide between (a) extending the Python sidecar or (b) a new Node sidecar. The existing url.extractor.ts has SSRF protection (private-ip.ts) that must be preserved on whichever path.
  - applies_to: services/markitdown/, services/api/src/modules/knowledge-base/extractors/url.extractor.ts
- **ux-bottleneck-audit** — Trigger rules being baked into TS classes is the elephant in the room — feature 09 wraps but does not delete. The 8 existing rule classes' predicate constants (e.g., stuck-onboarding's stallHours: 48) become the seed values for the first generation of TriggerRuleConfig.predicateJson rows.
  - applies_to: services/api/src/modules/ai-engine/trigger-engine/rules/, workspace/releases/2026-05-03-agentic-control-plane/features/09-trigger-rules-as-data/
- **ux-bottleneck-audit** — KB document edit/delete is a known TODO in Settings UI — without it, stale facts contaminate every send. Feature 03 (read-only chat) should at minimum expose `af_search_kb` so the founder can audit; feature 05 (write tools) should add `af_delete_kb_source` and `af_reindex_kb_source`. KnowledgeBaseService.deleteSource and .reindexSource already exist (kb.service.ts:249-301) — pure plumbing.
  - applies_to: packages/mcp-tools/src/tools/, apps/web/src/routes/projects/settings.tsx

## Gaps

### BrandProfile, Template, TemplateVersion (feature 01)
- **id:** 01-feature-yaml
- **confidence:** HIGH
- **current state:** Drafts carry inline subject/bodyHtml/bodyText. ProductFacts table holds parsed homepage facts as JSONB. No table for design tokens or reusable email artifacts.
- **gap:** All three models are net-new. Template needs a partial unique index on (projectId) WHERE isDefault=true (Postgres syntax in migration SQL — Prisma's @@unique can't express WHERE). Backfill: one default 'plain' template + one BrandProfile with default tokens per existing project so feature 07 doesn't crash on legacy projects.

### TriggerRuleConfig (feature 01 + feature 09)
- **id:** 01-feature-yaml + 09-feature-yaml
- **confidence:** HIGH
- **current state:** Eight TriggerRule enum values + 8 hardcoded TS matcher functions + Setting.frequencyPreset (lite/balanced/aggressive) drive the engine.
- **gap:** TriggerRuleConfig table absent. Feature 01 seeds 8 rows per project keyed on `kind` mirroring the enum. The TriggerRule Prisma enum stays — Draft.triggerRule depends on it. New TriggerRuleKind enum on TriggerRuleConfig adds `custom_segment` value not in TriggerRule.

### ChatSession + ChatMessage + ChatBudget + AgentAction (feature 01 + feature 03)
- **id:** 01-feature-yaml + 03-feature-yaml
- **confidence:** HIGH
- **current state:** Zero chat or agent-audit infrastructure. The closest precedent is DraftEditAudit (founder edits to drafts only).
- **gap:** Four new tables. ChatSession.surface enum (in_app vs mcp_stdio) is needed because feature 04 will write rows. ChatBudget keyed on (founderId) only so MCP and in-app share one wallet. AgentAction.idempotencyKey for MCP retry safety. AgentAction.beforeState/afterState JSONB for rollback.

### Audience + Sequence + SequenceStep + SequenceEnrollment (feature 01 + feature 11)
- **id:** 01-feature-yaml + 11-feature-yaml
- **confidence:** HIGH
- **current state:** TrackedUser filtering is one-dimensional in UI (lifecycleStage chip). No saved-segment table, no sequence/enrollment tables, no predicate DSL compiler.
- **gap:** Audience.predicateJson DSL needs a Zod schema + a Prisma WhereInput compiler with thorough tests (security-critical: it determines the rows the chat agent and rule engine pull). SequenceStep partial-unique on (sequenceId, position, variantKey) for A/B. SequenceEnrollment.nextSendAt indexed for the cron tick.

### MCP api_keys extension (feature 04)
- **id:** 04-feature-yaml
- **confidence:** HIGH
- **current state:** ApiKey table has {projectId, name, keyHash, last4, status, createdAt, revokedAt}. ApiKeyService.resolveByPlaintext returns project. ApiKeyGuard enforces 'sk_' prefix.
- **gap:** Need keyType ENUM('ingest','mcp'), scopes TEXT[], lastUsedAt TIMESTAMPTZ. ApiKeyGuard must branch on prefix to prevent ingest/MCP confusion. Need /projects/:id/mcp-keys CRUD and a separate UI tab. ApiKeyService.resolveByPlaintext should also update lastUsedAt on each call (best-effort, non-transactional).

### SSE transport in NestJS + EventSource consumer (feature 03)
- **id:** 03-feature-yaml
- **confidence:** HIGH
- **current state:** Zero SSE in the codebase. NestJS @Sse() decorator is supported by @nestjs/common but never used. Frontend uses setInterval polling exclusively.
- **gap:** POST /api/chat/sessions/:id/messages → returns turnId; GET /api/chat/sessions/:id/stream?turnId=... → @Sse() emitting 11 event types. Cookie-based JWT auth (arm_session) flows through APP_GUARD JwtAuthGuard automatically; verify CORS credentials:true covers SSE (it does — main.ts:21-24). No EventSource hook exists; new useChatStream hook mirrors the use-wizard-state shape.

### Cmd+K + slide-over chat panel (feature 03)
- **id:** 03-feature-yaml
- **confidence:** HIGH
- **current state:** DashboardLayout has sidebar + outlet, no chat affordance. Only Dialog primitive installed in apps/web/src/components/ui/. No global keyboard hook.
- **gap:** Sheet primitive (or Dialog with translate-x animation) needs adding. Global keydown listener on dashboard-layout.tsx for Cmd/Ctrl+K. Chat launcher pill anchored bottom-right of layout. ChatContextProvider at App root with React context for useChatContext({kind, id}).

### Brand-capture pipeline (feature 06)
- **id:** 06-feature-yaml
- **confidence:** MEDIUM
- **current state:** OnboardingImportService fetches homepage + /pricing via SSRF-guarded url.extractor → Claude extraction → ProductFacts row. No screenshot, no DOM-style extraction, no Playwright.
- **gap:** Three-source capture (DOM/computed-style + screenshot vision + voice text) requires either extending Python markitdown sidecar with Playwright (image grows ~200MB) OR a new Node services/brand-capture/ sidecar. Vision pass uses Claude Sonnet vision (existing AnthropicProvider supports image content blocks; SDK 0.39 does too). Voice pass reuses existing ClaudeExtractionClient pattern.

### MJML compile + render (feature 07)
- **id:** 07-feature-yaml
- **confidence:** HIGH
- **current state:** EmailRendererService consumes draft.bodyHtml/bodyText directly. No MJML dependency. No template-snapshot CI.
- **gap:** Add `mjml` npm dependency in services/api. Hand-author 2–4 skeletons in services/api/src/modules/templates/skeletons/*.mjml. Compile-time golden-snapshot tests via Vitest (use existing Jest if simpler — backend uses Jest). TemplateRendererService injected before EmailRendererService; renderer reads draft.templateId, fetches Template+BrandProfile, compiles MJML inline. FAIL-CLOSED on compile error mirrors existing unsubscribe-URL pattern.

### Reply intent classification beyond tone (feature 10)
- **id:** 10-feature-yaml
- **confidence:** HIGH
- **current state:** ToneAnalyserService classifies positive/neutral/negative via Claude tool-use, persists Reply.tone + Reply.toneReasoning. Negative tone auto-pauses sends to user (sets negativelyRepliedAt + decrements engagement).
- **gap:** Add Reply.intent ENUM (interested|question|blocker_pricing|blocker_feature|meeting_request|unsubscribe_implicit|out_of_office|spam|unknown), Reply.intentConfidence, Reply.extractedData JSONB, Reply.suggestedReplyDraftId FK→Draft. Add a parallel intent-analyser.service.ts (sibling to tone-analyser.service.ts) called after tone analysis. New DraftStatus = 'pending_reply' so reply-copilot drafts are visually distinct and never auto-send.

### Sequence stepper cron (feature 11)
- **id:** 11-feature-yaml
- **confidence:** MEDIUM
- **current state:** trigger-rules cron evaluates rules hourly per project. drafts-deadline cron flips pending→auto_sent at deadline. No sequence-stepper.
- **gap:** New BullMQ queue + scheduler + processor that selects SequenceEnrollments WHERE nextSendAt <= now() AND exitedAt IS NULL, advances currentStep, generates a Draft for the new step's templateId, computes nextSendAt = now + nextStep.delayHours. Cron tick frequency: every 5 min (more aggressive than trigger-rules' hourly because sequence delays can be sub-hour).

### ConversionAttribution (cross-cutting analytics for feature 03's get_metrics + chat tuning recommendations)
- **id:** data-model-report Gap 9
- **confidence:** MEDIUM
- **current state:** MonthlyUsage rolls up emailsSent/draftsQueued/repliesReceived per project per month. No table linking conversions back to drafts/templates/rules.
- **gap:** Not in the 11 features explicitly, but get_metrics tool (feature 03) becomes shallow without it. Recommend deferring to a later release — feature 03 should serve metrics from existing aggregates (MonthlyUsage + per-rule TriggerRuleRun.draftsEmitted) and surface 'attribution coming soon' rather than partially shipping.

### Draft.templateId + Draft.templateSlots + Draft.sequenceEnrollmentId (feature 01 schema additions to existing Draft model)
- **id:** 01-feature-yaml + 07-feature-yaml + 11-feature-yaml
- **confidence:** HIGH
- **current state:** Draft model has subject/bodyHtml/bodyText + triggerRule (enum) + project/trackedUser FKs. No template or sequence linkage.
- **gap:** Add nullable templateId String? @db.Uuid + relation to Template; add nullable templateSlots Json? @db.JsonB (the slot values used to compile this draft, kept for re-render); add nullable sequenceEnrollmentId String? @db.Uuid + sequenceStepId String? @db.Uuid. All nullable to preserve backward compatibility — existing drafts have null.

### Idempotency key on every MCP write tool (cross-cutting)
- **id:** MCP server design §7
- **confidence:** MEDIUM
- **current state:** IdempotencyModule exists (services/api/src/common/idempotency/) but is only used by /v1 ingest endpoints today.
- **gap:** Every MCP write tool (af_approve_draft, af_pause_user, af_revoke_api_key, etc.) must accept an idempotency_key argument and the executor must check Redis before invoking the underlying service. Without this, Claude Desktop process restarts can double-fire destructive actions.

## Concerns (render-only)

- Feature scope risk: The '17 working days = ~3.5 weeks' MCP estimate from the deep review excludes ChatBudget surface coordination, idempotency-key plumbing on every write tool, and key-prefix discrimination in ApiKeyGuard. Realistic feature-04 scope is closer to 7–8 dev-days, not 5.
- The MCP server `services/mcp/` is a NEW NestJS standalone app published to npm as `@ai-followups/mcp`. Bin-publishing from a workspace package with `pnpm` requires careful `files`+`bin` configuration in package.json AND a build that produces a self-contained CLI (the npm-published bundle should NOT depend on the parent monorepo's symlinks). Recommend using `tsup` or `unbuild` to produce a single ESM bundle for npm; `tsc` alone won't bundle dependencies.
- Cmd+K conflict potential: browsers' default Cmd+K opens 'search the web' in some contexts, and the existing dashboard layout has no global keyboard handler at all. Feature 03 must `event.preventDefault()` on Cmd/Ctrl+K within the dashboard scope but not elsewhere (so the auth pages keep browser default). Test on macOS Safari, Chrome, and Firefox.
- MJML in browser is a non-starter for preview — adds ~700KB. The deep review correctly says preview compiles server-side and streams HTML back. But that means every chat refinement turn is one round-trip MJML compile + iframe re-render — at 50ms compile + 100ms streaming, well under the 800ms target. Verify under load (multiple concurrent founders refining different templates simultaneously) — the server-side mjml dependency is synchronous and will block the Node event loop on each compile.
- The Anthropic SDK 0.39.0 pinned in services/api supports tool-use streaming and prompt-cache cache_control on tools, BUT the chat orchestrator's two-cache-breakpoint strategy (system + tools) requires the multi-block system: array form already in use in claude-draft.service.ts. Confirm the chat orchestrator follows the same pattern and DOES NOT inline Date.now() or any timestamp into the cacheable tool descriptions (which would invalidate the cache every turn).
- Feature 11 (audiences + sequences) is the largest unknown. The predicate DSL compiler is the single security-critical surface — a buggy compiler could let one founder's chat tool query another's user data via predicate injection. Recommend: (a) whitelist of operators + fields enforced by Zod; (b) all generated Prisma where clauses include `projectId: ctx.projectId` as the AND root, never accepting projectId from the predicate.
- The current codebase has zero LLM-cost telemetry. Anthropic responses include input/output token counts on usage, but no service stores them. Feature 03's ChatBudget enforcement REQUIRES a cost tracker — feature 01's ChatBudget table is the destination, but the cost-write path (per Anthropic call → micro-USD computation → spentMicroUsd increment) is greenfield and easy to forget.
- BrandProfile capture (feature 06) generates a PDF/PNG screenshot if the vision pass uses one. Where does the binary live? The existing markitdown sidecar returns markdown text only. If feature 06 needs to ship the screenshot to Claude vision, it needs S3/blob storage OR send it inline as base64 in the Anthropic API call (5MB limit per image). Recommend inline base64 for MVP — defers blob-storage decision to v1.

## Suggestions (render-only)

- Bundle `Draft.templateId`, `Draft.templateSlots`, `Draft.sequenceEnrollmentId`, `Draft.sequenceStepId` into the feature-01 migration even though only feature 07 and 11 use them. Adding nullable columns to Draft later requires backfill on a large table; do it once.
- Add `pending_reply` to the DraftStatus enum in feature 01 (currently the enum has 8 values: pending, approved, edited, auto_sent, postponed, skipped, escalated, expired). Feature 10 (reply copilot) needs this distinction so reply-copilot drafts are visually separate in the queue and gated against autopilot.
- Make the AgentAction table the single audit substrate for BOTH in-app chat and MCP tool calls (discriminator: surface ENUM('in_app_chat','mcp_stdio')) instead of two separate tables. The mcp-server-design report's mcp_audit_log and the data-model report's agent_actions are the same concept.
- Key the ChatBudget table on `founderId` (not `founderId + surface`) so MCP and in-app chat draw from the same monthly wallet. Two-surface accounting was implied by neither report; making it explicit prevents a founder from doubling their effective spend by alternating surfaces.
- For brand capture (feature 06), choose Option B: a new `services/brand-capture/` Node + Playwright sidecar instead of extending Python markitdown. Reasons: (1) Playwright in Python (`playwright-python`) is heavier than Node Playwright; (2) the existing markitdown sidecar is narrow-purpose and adding Playwright pollutes its image; (3) Node Playwright shares language with the rest of the platform, easier to test alongside other services. Cost: one new Dockerfile and docker-compose entry.
- Reuse `services/api/src/modules/knowledge-base/prompt-cache-prefix.ts` (`buildPromptCachePrefix`) for the chat orchestrator's per-project KB excerpt cache block — it's deterministic, byte-stable, dependency-free. Don't write a parallel helper.
- Make the chat tool registry (`packages/mcp-tools`) accept the existing `PrismaClient` types as its handler context. The InProcessExecutor (chat) and MCPExecutor (MCP) differ only in *how* they pass the client — chat passes the live PrismaService, MCP passes an HTTP-loopback client that hits services/api endpoints — but the tool handler signature `(args, ctx) => Promise<ToolResult>` is identical. This keeps tools 100% reusable.
- For the MCP server's stdio CLI bundle (feature 04), use `tsup` not `tsc` — produces a single self-contained ESM file, ~80KB, no symlink dependencies, ready for `npx -y @ai-followups/mcp`. Add `tsup` to packages/mcp-tools/services/mcp build pipelines only.
- Surface a 'Claude activity timeline' in apps/web (feature 04 success criteria implicitly need it) — wire it from the AgentAction table with a chronological table similar to the existing Replies feed. Reuse the table styling from queue.tsx.
- Document in the feature-01 PR the exact SQL for the partial unique index (`CREATE UNIQUE INDEX one_default_per_project ON templates (project_id) WHERE is_default = true;`) — Prisma's @@unique cannot express WHERE clauses, so this must be hand-written in the migration SQL file.
- When introducing the MCP key prefix (e.g. `AF_MCP_`), add a one-time data migration that prefixes existing API keys with `sk_` if they don't already have one — defensive against any older test keys minted before the guard was added.

## Domain Model

### Founder
- **confidence:** HIGH
- **home service:** services/api
- **states:** active, disabled
- **relationships:** Project (has_many), DraftEditAudit (has_many), ChatSession (has_many) — NEW, ChatBudget (has_one) — NEW, AgentAction (has_many) — NEW, TemplateEdit (has_many) — NEW

### Project
- **confidence:** HIGH
- **home service:** services/api
- **states:** active, paused_bounce, paused_spam, paused_manual
- **relationships:** Founder (belongs_to), ApiKey (has_many), TrackedUser (has_many), Setting (has_one), Domain (has_one), ProductFacts (has_one), BrandProfile (has_one) — NEW, Template (has_many) — NEW, TriggerRuleConfig (has_many) — NEW, Audience (has_many) — NEW, Sequence (has_many) — NEW

### ApiKey
- **confidence:** HIGH
- **home service:** services/api
- **states:** active, revoked
- **relationships:** Project (belongs_to)
- **notes:** EXTEND in feature 04: keyType ENUM('ingest','mcp'), scopes TEXT[], lastUsedAt TIMESTAMPTZ. Existing keyType-less rows backfill to 'ingest'. ApiKeyGuard branches on prefix ('sk_' for ingest, 'AF_MCP_' for mcp).

### TrackedUser
- **confidence:** HIGH
- **home service:** services/api
- **states:** lifecycleStage: signed_up | onboarding | trial | activated | converted | past_due | at_risk | cancelled | churned | unsubscribed
- **relationships:** Project (belongs_to), Event (has_many), Draft (has_many), EmailSendLog (has_many), Reply (has_many), SequenceEnrollment (has_many) — NEW
- **notes:** planName/planInterval/planMrr/planChangedAt denormalised from subscription_changed events; supports audience predicates like 'all yearly subscribers' without scanning event JSON.

### Draft
- **confidence:** HIGH
- **home service:** services/api
- **states:** pending, approved, edited, auto_sent, postponed, skipped, escalated, expired, pending_reply (NEW — reply-copilot)
- **relationships:** Project (belongs_to), TrackedUser (belongs_to), DraftEditAudit (has_many), EmailSendLog (has_one), Reply (has_many), Template (belongs_to, NULLABLE) — NEW, SequenceStep (belongs_to, NULLABLE) — NEW, SequenceEnrollment (belongs_to, NULLABLE) — NEW
- **notes:** Add templateId UUID? + templateSlots Json? + sequenceEnrollmentId UUID? + sequenceStepId UUID? — all nullable for backward compat.

### Template (NEW)
- **confidence:** HIGH
- **home service:** services/api
- **states:** draft, active, archived
- **relationships:** Project (belongs_to), BrandProfile (belongs_to, NULLABLE), TemplateVersion (has_many), TemplateEdit (has_many), Draft (has_many), TriggerRuleConfig (has_many — defaultTemplateId), SequenceStep (has_many)
- **notes:** Partial unique index on (projectId) WHERE isDefault=true (must be hand-written SQL in migration). brandSnapshot Json keeps tokens at promote-time so historical sends are reproducible. slotDefaults Json defines the starting copy.

### TemplateVersion (NEW)
- **confidence:** HIGH
- **home service:** services/api
- **states:** 
- **relationships:** Template (belongs_to)
- **notes:** Append-only — created on every Template mutation. snapshot Json holds full prior state for diff/rollback.

### TemplateEdit (NEW)
- **confidence:** HIGH
- **home service:** services/api
- **states:** 
- **relationships:** Template (belongs_to), Founder (belongs_to)
- **notes:** Append-only patch log — discriminated union {kind: 'brand_patch'|'slot_patch'|'skeleton_swap', ...}. Drives undo + history sidebar.

### BrandProfile (NEW)
- **confidence:** HIGH
- **home service:** services/api
- **states:** 
- **relationships:** Project (belongs_to, UNIQUE — one per project), Template (has_many)
- **notes:** Color/typography/voice tokens captured from landing page. rawSnapshot Json holds full DTCG dump for re-derivation. capturedFromUrl + capturedAt for provenance.

### TriggerRuleConfig (NEW)
- **confidence:** HIGH
- **home service:** services/api
- **states:** 
- **relationships:** Project (belongs_to), Audience (belongs_to, NULLABLE), Template (belongs_to as defaultTemplate, NULLABLE)
- **notes:** kind ENUM mirrors TriggerRule + custom_segment. predicateJson holds per-kind config (e.g., {stallHours: 48} for stuck_onboarding). Backfilled at feature 01 with 8 rows per existing project, predicateJson empty until feature 09.

### ChatSession (NEW)
- **confidence:** HIGH
- **home service:** services/api
- **states:** 
- **relationships:** Founder (belongs_to), Project (belongs_to, NULLABLE — global sessions allowed), ChatMessage (has_many), AgentAction (has_many)
- **notes:** surface ENUM('in_app','mcp_stdio') discriminates origin. summarySoFar Text + summaryUpToMsgId for sliding-window summarisation. totalInput/Output/CacheRead/CacheWrite/CostMicroUsd for telemetry.

### ChatMessage (NEW)
- **confidence:** HIGH
- **home service:** services/api
- **states:** role: user | assistant | tool_call | tool_result | system
- **relationships:** ChatSession (belongs_to), AgentAction (has_many — when role=tool_call)
- **notes:** content Json holds the Anthropic content-block array verbatim (text|tool_use|tool_result blocks). pageContext Json snapshots the React context at send-time. toolUseId links tool_call ↔ tool_result.

### ChatBudget (NEW)
- **confidence:** HIGH
- **home service:** services/api
- **states:** 
- **relationships:** Founder (belongs_to, UNIQUE)
- **notes:** Keyed on founderId only — MCP and in-app draw from one wallet. monthlyCapMicroUsd default $2 (200000 micro-USD). Reset by month-key column. Daily counter messagesToday + messagesDayKey for free-tier limit.

### AgentAction (NEW)
- **confidence:** HIGH
- **home service:** services/api
- **states:** pending | confirmed | executed | failed | rolled_back
- **relationships:** ChatSession (belongs_to, NULLABLE), ChatMessage (belongs_to, NULLABLE), Founder (belongs_to), Project (belongs_to, NULLABLE), ApiKey (belongs_to, NULLABLE — set when MCP)
- **notes:** Single audit substrate for BOTH in-app chat AND MCP. surface ENUM('in_app_chat','mcp_stdio') discriminates. beforeState/afterState Json drive rollback. idempotencyKey for MCP retry safety. Indexes on (projectId, createdAt desc), (founderId, createdAt desc), (status, requiresApproval).

### Audience (NEW)
- **confidence:** HIGH
- **home service:** services/api
- **states:** 
- **relationships:** Project (belongs_to), TriggerRuleConfig (has_many — bound by audienceId), Sequence (has_many — entry condition)
- **notes:** predicateJson DSL: {all: [...], any: [...]} of {field, op, value} with op ∈ eq|neq|in|nin|gt|gte|lt|lte|contains|exists. Compiled to Prisma WhereInput by a pure function with mandatory test coverage. cachedCount + cachedAt for fast UI tiles.

### Sequence (NEW)
- **confidence:** MEDIUM
- **home service:** services/api
- **states:** draft, active, paused, archived
- **relationships:** Project (belongs_to), Audience (belongs_to, NULLABLE), TriggerRuleConfig (belongs_to, NULLABLE), SequenceStep (has_many), SequenceEnrollment (has_many)
- **notes:** Entry condition: audience OR trigger-rule. exitOnReply default true. goalKeyActionId for conversion exit.

### SequenceStep (NEW)
- **confidence:** MEDIUM
- **home service:** services/api
- **states:** 
- **relationships:** Sequence (belongs_to), Template (belongs_to, NULLABLE)
- **notes:** Unique on (sequenceId, position, variantKey) for A/B (variantKey 'A'|'B'|'C'). delayHours = wait from previous step. exitCondition Json for early exit (e.g. {key_action: uuid}).

### SequenceEnrollment (NEW)
- **confidence:** MEDIUM
- **home service:** services/api
- **states:** enrolled (no exitedAt), exited (exitedAt set; reason: completed | replied | converted | unsubscribed | manual)
- **relationships:** Sequence (belongs_to), TrackedUser (belongs_to), Draft (has_many — via attribution columns)
- **notes:** Unique on (sequenceId, trackedUserId) — one enrollment per user per sequence. Index on (nextSendAt, exitedAt) for the cron tick.

## Business Rules

- **Every sent email is logged transactionally — EmailSendLog row created in the SAME prisma.$transaction as draft.status=sent flip. Splitting them creates a sent email with no audit on crash.**
  - source: codebase
  - source_detail: services/api/src/modules/email-sending/send-orchestrator.service.ts:174-193
  - enforcement: code_invariant_with_compensation
  - applies_to: Draft, EmailSendLog, AgentAction (mirror this for write-tool execution)
- **Autopilot is hard-gated by DKIM verification — drafts cannot auto_send until Domain.dkimVerified=true. Drafts whose deadline elapses while unverified defer (deadline_at += 1h, status stays pending). Test sends via trial subdomain are explicitly allowed.**
  - source: codebase
  - source_detail: services/api/src/modules/drafts/CLAUDE.md (DKIM verification gate section)
  - enforcement: pre_send_gate_in_processor
  - applies_to: Draft, Domain
- **Trigger evaluation is hourly, not per-event. Events mutate user state; the cron later evaluates 8 trigger rules across all users per project. Per-event draft generation is forbidden.**
  - source: codebase
  - source_detail: services/api/src/modules/ai-engine/trigger-engine/trigger-rules.scheduler.ts (cron schedule via AI_ENGINE_HOURLY_CRON)
  - enforcement: scheduler_design
  - applies_to: Event, Draft, TriggerRuleRun, TriggerRuleConfig (NEW — same hourly cron, just config-driven)
- **Quiet hours 22:00–08:00 in client timezone — drafts whose deadline falls inside quiet hours wait until next open window. pushOutOfQuietHours is a pure Luxon-only function.**
  - source: codebase
  - source_detail: services/api/src/modules/ai-engine/quiet-hours.ts; services/api/src/modules/drafts/quiet-hours.combiner.ts
  - enforcement: pure_function_in_orchestrator
  - applies_to: Draft.deadlineAt, Sequence step delivery times (feature 11 must reuse)
- **Throttle 20 drafts/hour/project max, top-N by engagement_score then deadline_at. Naive token-bucket is insufficient.**
  - source: codebase
  - source_detail: services/api/src/modules/drafts/CLAUDE.md (Throttle implementation)
  - enforcement: per_tick_top_n_selection
  - applies_to: Draft, Sequence step delivery (feature 11 inherits)
- **AI does NOT reply on behalf of the client in MVP — REQ-072. Reply-copilot drafts (feature 10) are pending_reply; never auto-send. Postmark inbound webhooks are tone-classified; negative tone auto-pauses sends.**
  - source: cross_source
  - source_detail: repo CLAUDE.md (Reply Handling section); deep-review intake README (out-of-scope)
  - enforcement: domain_status_pending_reply + autopilot_gate_excludes_pending_reply
  - applies_to: Reply, Draft, TrackedUser.negativelyRepliedAt
- **Project ownership enforcement — every controller endpoint calls ProjectsService.getOwned(founderId, projectId) which 404s on missing/non-owner. Chat tools MUST inherit this — there is no privileged 'agent' bypass path.**
  - source: codebase
  - source_detail: services/api/src/modules/projects/projects.service.ts:35-43; called from every controller (e.g. api-key.controller.ts:31, drafts.controller.ts via service)
  - enforcement: per_request_db_check
  - applies_to: Project, Chat tools, MCP tools
- **MCP key = single project. One AF_MCP_ key authorises one project; founders with N projects connect N MCP servers to Claude Desktop with distinct names (af-followups-acme, af-followups-betacorp). Tool handlers must reject project_id arguments that differ from auth context.**
  - source: intake
  - source_detail: deep-review reports/2026-05-03-mcp-server-design.md §3 + §7
  - enforcement: validation_layer_in_tool_dispatch
  - applies_to: ApiKey, AgentAction
- **RFC 8058 one-click unsubscribe (POST, not GET redirect) is mandatory on every send. EmailRendererService throws if buildUnsubscribeUrl returns falsy — fail-closed before any DB transaction.**
  - source: codebase
  - source_detail: services/api/src/modules/email-sending/email-renderer.service.ts:124-143
  - enforcement: fail_closed_in_renderer
  - applies_to: EmailSendLog, RFC 8058 List-Unsubscribe headers
- **Confirmation tokens for every destructive op — 60s expiry, single-use, HMAC-signed, Redis-stored. The agent cannot one-shot a destructive action. Bulk operations have a hard cap (MAX_BULK_OPERATIONS=200 per the chat report; same cap should govern MCP).**
  - source: cross_source
  - source_detail: deep-review reports/2026-05-03-chatbot-architecture-plan.md §3 + reports/2026-05-03-mcp-server-design.md §7
  - enforcement: redis_token_store + tool_dispatch_check
  - applies_to: AgentAction.requiresApproval, ChatConfirmationStore (NEW)
- **ChatBudget caps founder spend per month — keyed on founderId only, NOT founderId+surface, so MCP and in-app share one wallet. Returns 429 cap_exceeded when monthlyCapMicroUsd reached. Free plan: 50 messages/day, $0.50/mo. Paid: 500/day, $5/mo.**
  - source: cross_source
  - source_detail: deep-review reports/2026-05-03-chatbot-architecture-plan.md §6 + cross-cutting concern from this research
  - enforcement: middleware_in_chat_orchestrator + middleware_in_mcp_executor
  - applies_to: ChatBudget, ChatSession, AgentAction (cost columns)
- **Custom trigger rule predicates compile to Prisma WhereInput via a pure compileAudiencePredicate(p): WhereInput function. The compiler MUST inject `projectId: ctx.projectId` as the AND root — never accept projectId from the predicate. This is a security boundary, not a convention.**
  - source: cross_source
  - source_detail: deep-review reports/2026-05-03-data-model-capability-gaps.md Gap 3 + this research's concerns section
  - enforcement: code_invariant_in_compiler + tests_for_injection_attempts
  - applies_to: Audience, TriggerRuleConfig (custom_segment kind)
- **Cohort safety — chat write tools refuse operations affecting >MAX_BULK_OPERATIONS users (200 by default). Returned as cohort_too_large error to the agent.**
  - source: intake
  - source_detail: deep-review reports/2026-05-03-chatbot-architecture-plan.md §3 (ChatToolRegistry.execute)
  - enforcement: per_tool_dry_run_estimateImpact
  - applies_to: Chat tools, MCP tools
- **Hallucination logging is mandatory and transactional for autopilot drafts (existing rule). Extend to AgentAction: every chat/MCP tool execution writes one AgentAction row in the same transaction as the underlying mutation.**
  - source: cross_source
  - source_detail: repo CLAUDE.md (Draft Lifecycle Logic — Hallucination log) + this research
  - enforcement: code_invariant_in_tool_executors
  - applies_to: AgentAction, EmailSendLog, DraftEditAudit

## Integration Map

- **trigger-rules hourly tick** [cron_job]
  - from: services/api
  - to: services/api (BullMQ queue)
  - entities: Project, TrackedUser, TriggerRuleConfig (after feature 09), Draft, TriggerRuleRun
  - notes: Existing — schedule via TriggerRulesScheduler.onModuleInit; concurrency:1 worker; reads enabled TriggerRuleConfig rows ordered by priority.
- **drafts-deadline tick (every minute)** [cron_job]
  - from: services/api
  - to: services/api (BullMQ queue)
  - entities: Draft, Domain, EmailSendLog
  - notes: Existing — flips pending → auto_sent at deadline. DKIM-gated. Touches SendOrchestrator.
- **sequence-stepper tick (every 5 min) — NEW feature 11** [cron_job]
  - from: services/api
  - to: services/api (BullMQ queue NEW)
  - entities: SequenceEnrollment, SequenceStep, Template, Draft
  - notes: Selects enrollments WHERE nextSendAt <= now() AND exitedAt IS NULL. Generates a draft per advanced step. Reuses pushOutOfQuietHours + throttle.
- **chat-summarizer (background, on-demand) — NEW feature 03** [cron_job]
  - from: services/api
  - to: services/api (BullMQ queue NEW)
  - entities: ChatSession, ChatMessage
  - notes: Fire-and-forget Haiku call to compress messages older than the live N=20 window into ChatSession.summarySoFar. NOT in user-facing latency path.
- **POST /api/chat/sessions/:id/messages → kicks SSE stream — NEW feature 03** [api_call]
  - from: apps/web (chat slide-over)
  - to: services/api/modules/chat
  - entities: ChatSession, ChatMessage, AgentAction (when tool_use), ChatBudget
  - notes: JWT-authenticated via cookie arm_session. POST creates the user message + turnId; GET /stream?turnId opens @Sse() emitting 11 event types.
- **stdio MCP protocol calls — NEW feature 04** [api_call]
  - from: Claude Desktop (founder local)
  - to: services/mcp (NEW NestJS standalone)
  - entities: ApiKey (key_type=mcp), AgentAction
  - notes: Spawned by Claude Desktop via npx @ai-followups/mcp. AF_MCP_KEY in env/argv. Each tool call HTTP-loopbacks to services/api with Bearer AF_MCP_xxx — services/api treats it as project-scoped auth via ApiKeyService.resolveByPlaintext.
- **POST /v1/users + POST /v1/events (existing — ingest)** [api_call]
  - from: Customer's SaaS backend
  - to: services/api/modules/ingest
  - entities: TrackedUser, Event, ApiKey (key_type=ingest)
  - notes: Bearer 'sk_...' via ApiKeyGuard. RateLimitGuard applied. Idempotent. Project-paused → 403.
- **Postmark inbound (reply received)** [webhook_in]
  - from: Postmark
  - to: services/api/modules/reply-handling
  - entities: Reply, TrackedUser (negativelyRepliedAt), ToneAnalyserService, IntentAnalyserService (NEW feature 10)
  - notes: Existing tone analysis; feature 10 adds parallel intent analysis + creates Draft with status=pending_reply for the reply copilot.
- **Postmark deliverability (sent/opened/bounced/complained)** [webhook_in]
  - from: Postmark
  - to: services/api/modules/email-sending
  - entities: EmailSendLog, Suppression
  - notes: Basic-auth gated (POSTMARK_WEBHOOK_USER/PASS). Updates EmailSendLog.status + creates Suppression on hard bounces and complaints.
- **Anthropic Messages API** [external_api]
  - from: services/api (AnthropicProvider)
  - to: Anthropic Cloud
  - entities: Draft (existing), Reply (tone), ChatMessage (NEW), AgentAction (NEW — token usage), Template (NEW — vision + slot generation), BrandProfile (NEW — vision)
  - notes: SDK ^0.39.0. cache_control supported on system blocks (and tools). Streaming via messages.stream() for SSE. Tool-use via tools[] + tool_choice.
- **OpenAI Embeddings (text-embedding-ada-002)** [external_api]
  - from: services/api (OpenAiEmbeddingsClient)
  - to: OpenAI
  - entities: KnowledgeChunk (existing — pgvector), Audience predicate over text fields (potential, feature 11)
  - notes: 1536-dim. HNSW index hand-managed in raw SQL — must NEVER be dropped by future migrations.
- **Markitdown sidecar (PDF/DOCX/HTML → MD)** [external_api]
  - from: services/api (MarkitdownClient)
  - to: services/markitdown (Python sidecar)
  - entities: KnowledgeSource, KnowledgeChunk
  - notes: Existing. Does NOT include Playwright. Feature 06 brand capture should ship as a separate services/brand-capture/ Node sidecar (recommended) instead of extending this.
- **Claude Desktop spawns npx @ai-followups/mcp child process — NEW feature 04** [process_spawn]
  - from: Claude Desktop
  - to: services/mcp CLI bin
  - entities: ApiKey (key_type=mcp)
  - notes: Long-lived stdio child process. AF_MCP_KEY read from env on startup. Process restarts → idempotency_key on every write tool prevents double-fire.
- **ChatConfirmationStore — 60s tokens — NEW feature 05** [redis_kv]
  - from: services/api/modules/chat
  - to: Redis
  - entities: AgentAction (requiresApproval)
  - notes: Reuses REDIS_CLIENT injection token from common/redis. HMAC-signed, single-use, scoped to (toolUseId, founderId).
- **Rate limiting (existing) + MCP per-key bucket (NEW feature 04)** [redis_kv]
  - from: services/api
  - to: Redis
  - entities: ApiKey, MCP tool calls
  - notes: RateLimitService is wired today for ingest; extend with per-(api_key_id, tool_name) bucket for MCP.

## Open Questions

All non-blocking. Auto-resolved with `default_assumption` per `/release start` step 7. See `research-output.yaml` `resolved_questions` for the persisted resolutions.

### Should `Draft.templateSlots` Json column be added in feature 01 alongside `Draft.templateId`, or deferred to feature 07?
- **blocking:** no
- **source:** data-model-report Open Question 3 + cross-cutting analysis
- **context:** Feature 07 generates drafts from templates with per-draft slot values (subject content, paragraphs, etc.). If templateSlots lives only on the Template (slotDefaults), then per-draft personalisation has nowhere to persist — re-rendering a historical draft would lose its personalised body. Adding the column in feature 01 is purely additive (nullable Json) and avoids a follow-on migration. Deferring forces feature 07 to either (a) ship its own migration or (b) re-derive slots on every render from project + KB at draft-creation time.
- **resolution (auto, default_assumption):** Add Draft.templateSlots Json? @db.JsonB in feature 01 alongside templateId, sequenceEnrollmentId, sequenceStepId. All four columns nullable for backward compat. Total cost: ~10 LOC of Prisma schema. Eliminates a future migration.

### Should AgentAction be a single shared audit table for both in-app chat and MCP, or two separate tables (agent_actions for chat, mcp_audit_log for MCP)?
- **blocking:** no
- **source:** cross_source — chatbot-architecture-plan §3 + mcp-server-design §7
- **context:** The data-model report (Gap 6) proposes AgentAction. The MCP server design (§7) proposes mcp_audit_log as a separate table. Both records hold near-identical columns. A single table with a `surface` enum is simpler, makes the founder-facing 'Claude activity' UI a single query, and matches the cross-cutting decision 'one shared tool registry, two executors.' Two separate tables make MCP-specific columns (apiKeyId, ip) cleaner but duplicate the audit code paths.
- **resolution (auto, default_assumption):** Single agent_actions table with surface ENUM('in_app_chat','mcp_stdio'), apiKeyId nullable (set when surface='mcp_stdio'), ipAddress nullable. Index on (projectId, createdAt desc) drives the activity timeline UI.

### For brand-capture (feature 06), Python markitdown sidecar extension vs new Node services/brand-capture sidecar?
- **blocking:** no
- **source:** cross_source — template-generation-strategy §1.2 + this research
- **context:** Three-source brand capture needs Playwright (DOM + screenshot). The existing markitdown Python sidecar wraps the Markitdown library and does NOT include Playwright. Adding it grows the image ~200MB and pollutes a narrow-purpose service. A new Node sidecar duplicates a process but uses Playwright/Node which is closer to the rest of the platform's language.
- **resolution (auto, default_assumption):** New services/brand-capture/ Node + Playwright sidecar. One new Dockerfile, one new docker-compose entry, listens on a random port (e.g. 51281). markitdown stays narrow. brand-capture exposes POST /capture {url} → {tokens, screenshot_base64, voice_text}.

### Should the chat slide-over use a Sheet component (new dependency or hand-rolled) or extend the existing Dialog primitive with translate-x animations?
- **blocking:** no
- **source:** frontend gap analysis
- **context:** Radix Dialog is installed and is the only modal pattern in apps/web today. Sheet is a shadcn-ui pattern that wraps Dialog with side-anchored positioning and translate-x animations. Hand-rolling adds ~80 LOC; installing the Sheet pattern from shadcn registry adds two files.
- **resolution (auto, default_assumption):** Add a new sheet.tsx primitive in apps/web/src/components/ui/ following the shadcn pattern. Reuse @radix-ui/react-dialog (already installed). Right-side anchored, max-width ~480px, blocks clicks on backdrop. Cmd+K toggles open/closed. Mobile collapses to full-screen.

### Should `Draft.pending_reply` enum value be added in feature 01 or feature 10?
- **blocking:** no
- **source:** this research's cross-cutting analysis
- **context:** Feature 10 (reply copilot) creates AI-suggested reply drafts that must NEVER auto-send (REQ-072). Today's DraftStatus has no value to express 'queued for founder approval, never auto'. Feature 10 either adds the enum value (a migration) or repurposes 'escalated' (semantically wrong — escalated means low confidence). Adding it in feature 01 is a 1-line change.
- **resolution (auto, default_assumption):** Add `pending_reply` to the DraftStatus enum in feature 01's schema migration. Feature 10 then writes drafts with status='pending_reply'. The autopilot gate excludes this status from auto_sent transitions (already excludes anything not in [pending, approved, edited] per send-orchestrator.ts:42-46).
