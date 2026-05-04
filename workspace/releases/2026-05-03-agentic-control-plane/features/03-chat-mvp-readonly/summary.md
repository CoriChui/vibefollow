# Summary — Feature 03: chat-mvp-readonly

**Status:** completed — 2026-05-04
**Release:** 2026-05-03-agentic-control-plane
**Branch:** feature/03-chat-mvp-readonly (merged into main, removed)

## Goal

Ship the in-app chatbot in read-only form: founders ask Claude questions about their data and get streamed text + tool-result cards back. Slide-over via Cmd+K, 4 read tools, Haiku-only, ChatBudget caps, prompt caching, session 24h reuse, BullMQ summarizer.

## Success criteria — all 8 PASS

| # | Criterion | Result |
|---|---|---|
| 1 | Cmd+K + slide-over + page-context auto-injection on 5 routes | PASS |
| 2 | Streamed Claude turn calls 1 of 4 read tools, renders ToolCallCard | PASS |
| 3 | Tool results show rowCount + clickable refs to underlying pages | PASS |
| 4 | ChatBudget 429 with cap_exceeded code + clear message | PASS |
| 5 | ChatSession 24h reuse via GET /api/chat/sessions/active | PASS |
| 6 | BullMQ summarizer compresses old messages into summarySoFar | PASS |
| 7 | Prompt caching wired (4-block system, ≥30% cache-read math verified) | PASS |
| 8 | Unit + e2e tests on registry, SSE event-shape, cost-tracker, lifecycle | PASS |

## Business rules — both enforced

- **ChatSession.projectId immutable** — `validateProjectBinding` throws `session_project_mismatch`
- **Cacheable blocks byte-stable** — `CHAT_SYSTEM_PROMPT` frozen + `TOOL_DEFINITIONS.Object.freeze()` + alphabetical sort + `chat.prompt-cache.spec.ts` enforces

## Tasks (5 — all completed)

| # | Task | Commit | Description |
|---|---|---|---|
| 4 | `chat-frontend-slideover` | 775ae45 | Sheet + ChatSlideOver + chat-context + Cmd+K + SSE consumer + 5 route wirings |
| 1 | `chat-backend-foundation` | 2ba6f79 | ChatModule + 4 read tools + cost tracker + cacheable system prompt |
| 2 | `chat-sse-controller-budget` | 64633fd | SSE controller + session lifecycle + ChatBudget enforcement |
| 3 | `chat-summarizer-worker` | e8c925f | BullMQ summarizer compresses messages older than N=20 |
| 5 | `chat-prompt-cache-and-e2e` | 203362a | Prompt-cache invariants + chat.lifecycle.e2e-spec |
| — | (post-task fix) `chat.controller.e2e UUID + @Sse error semantics` | 227e5b2 | Fix UUID fixture + match NestJS @Sse error frame contract |

## Public surfaces delivered

**Backend** (`services/api/src/modules/chat/`):
- POST /api/chat/sessions, GET /api/chat/sessions/active, GET /api/chat/sessions/:id, POST /api/chat/sessions/:id/messages (SSE)
- 11 SSE event types: text_delta, tool_use_start, tool_use_input_delta, tool_use_executing, tool_use_result, model_switched, usage, confirmation_required, error, done, heartbeat
- 4 read tools (af_list_users, af_get_user_profile, af_get_metrics, af_search_kb) registered via `@ai-revenue-manager/mcp-tools`
- ChatBudgetService (preflight 429, postflight atomic spend bump)
- ChatSummarizerProcessor (BullMQ, idempotent via summaryUpToMsgId pointer)
- CostTracker (Haiku 4.5 micro-USD math, cache-read discount)

**Frontend** (`apps/web/`):
- New `components/ui/sheet.tsx` shadcn primitive (right-anchored, Radix Dialog)
- `lib/chat-context.tsx` Provider + useChatContext hook
- `hooks/{useCmdK, useChatStream}.ts` — fetch + ReadableStream SSE parser
- 5 chat components (ChatSlideOver, MessageList, ToolCallCard, MessageInput, UsageMeter)
- Page-context registration on /queue, users list, /projects/replies/:id, /analytics, /settings

## New env vars

- `ANTHROPIC_CHAT_MODEL` (default `claude-haiku-4-5-20251022`)
- `CHAT_TOOL_HOP_LIMIT` (default 8)

## Architectural decisions baked in

- **Slide-over (not /chat route)** — preserves underlying page; useChatContext resolves "this user" automatically
- **fetch + ReadableStream (not EventSource)** — EventSource cannot send POST bodies or auth headers
- **Haiku 4.5 hard-pinned** — Sonnet routing arrives in feature 05
- **No write tools** — confirmation-token plumbing in feature 05
- **4-block cacheable system array** with cache_control on blocks 0+1
- **Tools array sorted alphabetically** for byte-stability (enforced by spec)
- **24h session reuse window**, free $0.50/mo cap, paid $5/mo cap (subscription_tier resolution defaults to free until field exists)
- **NestJS @Sse error semantics** documented: synchronous exceptions surface as SSE `event: error` frames over HTTP 201, NOT as 4xx HTTP statuses
- **Single shared `agent_actions` table** + Draft column extensions inherited from feature 01

## Test counts

- Backend unit: 796 (was 731 after feature 02; +65 new)
- Backend e2e: chat.controller.e2e-spec (9 tests), chat.lifecycle.e2e-spec (5 tests) — all PASS
- Web: 307 (includes 6 new chat components/hooks specs)
- mcp-tools: 50 (no regression)

## Side effects

- TrackedUsersModule now exports TrackedUsersService (was provider-only)
- AiEngineModule now exports EmbeddingAdapter (previously unexported)
- @ai-revenue-manager/mcp-tools added as workspace dep on services/api
- Sheet primitive added to apps/web/src/components/ui/ (reusable beyond chat)

## Notes for downstream features

- **Feature 04 (MCP server)** — registers same 4 read tools (and may add more) via `packages/mcp-tools`. Reuses ToolRegistry, ToolHandlerCtx (`executorKind: 'mcp'`).
- **Feature 05 (chat write tools)** — adds destructive tools, wires real ConfirmationStore (replacing NoopConfirmationStore), implements Sonnet routing, surfaces `confirmation_required` SSE event (already declared in the union).
- **Feature 09 (trigger rules)** — registers natural-language → JSON predicate compiler tool.
- **Feature 10 (reply copilot)** — uses `DraftStatus.pending_reply` (shipped in feature 01) to mark AI-suggested replies; uses chat module to surface them.
- **Feature 11 (audiences)** — uses AudiencePredicateSchema (from feature 02) to compile predicates; sequence stepper uses BullMQ pattern established here.
