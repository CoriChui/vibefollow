# Plan — Feature 03: chat-mvp-readonly

Generated: 2026-05-04 by YOLO plan agent (opus). Source-of-truth structured YAML at the end.

## Strategy

Largest feature in the release apart from 06+07 (~12 dev-days human estimate). 5 tasks decomposed; backend (services/api) + frontend (apps/web) touch disjoint trees so wave 1 runs them in parallel. Tasks 2+3 then sequentially layer onto backend foundation. Final task is cross-cutting e2e + cache-stability invariant.

| # | Task | Tree | Depends on | Wave |
|---|---|---|---|---|
| 1 | chat-backend-foundation | services/api/src/modules/chat | — | 1 |
| 4 | chat-frontend-slideover | apps/web/src/{components,lib,hooks,routes} | — | 1 |
| 2 | chat-sse-controller-budget | services/api (extends task 1) | 1 | 2 |
| 3 | chat-summarizer-worker | services/api (extends task 1) | 1 | 3 |
| 5 | chat-prompt-cache-and-e2e | services/api (cross-cutting) | 1, 2, 3, 4 | 4 |

**Why tasks 2+3 are NOT parallel:** both touch `chat.module.ts` AND `chat.session.service.ts` — the `chat.session.service.ts.appendMessage` debounced enqueue (task 3) modifies the same file task 2 created. Serial avoids merge conflicts.

## Architectural decisions

- **Slide-over only, NOT /chat route** (intent_qa Q1) — preserves underlying page so `useChatContext()` resolves "this user" automatically
- **Haiku 4.5 hard-pinned** in this feature (Sonnet routing arrives in feature 05)
- **No write tools** (intent_qa Q2) — confirmation-token plumbing in feature 05
- **fetch + ReadableStream, NOT EventSource** for SSE consumer (EventSource cannot send POST bodies or auth headers)
- **4-block cacheable system array:** CHAT_SYSTEM_PROMPT (ephemeral) + project KB excerpt (ephemeral) + tool catalog version marker + dynamic page-context. cache_control on blocks 0+1.
- **Tool array sorted alphabetically** for byte-stability; unit test enforces (business_rule 2)
- **8-hop ceiling** on the agent loop to prevent runaway tool dispatching
- **24h session reuse window** via GET /api/chat/sessions/active
- **Free $0.50/mo, paid $5/mo** ChatBudget defaults; 429 with cap_exceeded envelope on overage
- **Sheet primitive** wraps existing `@radix-ui/react-dialog` (resolved Q4 from release research) — right-anchored, max-width 480px desktop / full-screen mobile

## Public surfaces

**Backend (services/api/src/modules/chat/):**
- POST /api/chat/sessions, GET /api/chat/sessions/active, GET /api/chat/sessions/:id, POST /api/chat/sessions/:id/messages (SSE)
- 11 SSE event types: text_delta, tool_use_start, tool_use_input_delta, tool_use_executing, tool_use_result, model_switched, usage, confirmation_required (declared, emitted in feature 05), error, done, heartbeat
- 4 read tools registered via `@ai-revenue-manager/mcp-tools` `defineTool`: af_list_users, af_get_user_profile, af_get_metrics, af_search_kb
- ChatBudgetService (preflight 429, postflight atomic spend bump)
- Summarizer BullMQ processor (compresses messages older than N=20 into summarySoFar)

**Frontend (apps/web/):**
- New `components/ui/sheet.tsx` shadcn primitive (reusable)
- `components/chat/{ChatSlideOver, MessageList, ToolCallCard, MessageInput, UsageMeter}.tsx`
- `lib/chat-context.tsx` — Provider + useChatContext hook
- `hooks/{useCmdK, useChatStream}.ts`
- Page-context registration on /queue, /users/:id, /replies/:id, /analytics, /settings

## New env vars

- `ANTHROPIC_CHAT_MODEL` — default Haiku 4.5 model id
- `CHAT_TOOL_HOP_LIMIT` — default 8

Both added to `packages/shared/src/schemas/env.ts` AND `.env.example` AND `scripts/generate-env-example.ts`.

## Risks (excerpt)

- SSE event union shared between backend + frontend (parallel tasks 1+4): both must agree on the 11 literal `type` strings up front. Locked in plan inputs; e2e in task 5 catches divergence.
- Live ≥30% cache hit-rate (criterion 7) cannot be verified by the verify agent without hitting Anthropic. Plan covers via byte-stability tests + stubbed-usage assertion + documented manual smoke.
- ChatBudget tier resolution may default to `free` for legacy founders without `subscription_tier` populated.
- BullMQ summarizer assumes Redis available; module logs warn at startup if not.

## Verification commands

- Lint + types: `pnpm lint`, `pnpm check-types`
- Tests: `pnpm --filter ./services/api test`, `pnpm --filter ./apps/web test`
- Plus: `pnpm --filter @ai-revenue-manager/mcp-tools test` (no regressions)

---

```yaml
# plan output (verbatim from opus plan agent — see release-run summary for the rendered version above)
# NOTE: full structured task definitions, verification, test_spec, coverage etc. live in the
# plan agent's output. The orchestrator parses tasks[] from the YAML below.

tasks:
  - id: chat-backend-foundation
    title: "Chat module scaffold, 4 read tools, cacheable system prompt, cost tracker"
    files:
      - services/api/src/modules/chat/chat.module.ts
      - services/api/src/modules/chat/chat.types.ts
      - services/api/src/modules/chat/chat.orchestrator.ts
      - services/api/src/modules/chat/chat.session.service.ts
      - services/api/src/modules/chat/chat.tool-registry.ts
      - services/api/src/modules/chat/cost-tracker.ts
      - services/api/src/modules/chat/system-prompt.ts
      - services/api/src/modules/chat/tool-definitions.ts
      - services/api/src/modules/chat/tools/af-list-users.tool.ts
      - services/api/src/modules/chat/tools/af-get-user-profile.tool.ts
      - services/api/src/modules/chat/tools/af-get-metrics.tool.ts
      - services/api/src/modules/chat/tools/af-search-kb.tool.ts
      - services/api/src/modules/chat/index.ts
      - services/api/src/app.module.ts
      - packages/shared/src/schemas/env.ts
      - scripts/generate-env-example.ts
      - .env.example
      - services/api/src/modules/chat/CLAUDE.md
    depends_on: []
    test_spec: |
      cost-tracker, tool-definitions byte-stability, orchestrator one-tool round-trip,
      session.service findOrCreateActive 24h reuse + project-binding immutability,
      af-list-users tool happy path + unknown_user envelope.
    constraints:
      - "ChatSession.projectId immutable after creation (business_rule 1)"
      - "Cacheable blocks byte-stable (business_rule 2)"
      - "Haiku 4.5 only"

  - id: chat-sse-controller-budget
    title: "SSE chat controller, session lifecycle endpoints, ChatBudget cap enforcement"
    files:
      - services/api/src/modules/chat/chat.controller.ts
      - services/api/src/modules/chat/chat.sse-events.ts
      - services/api/src/modules/chat/chat.budget.service.ts
      - services/api/src/modules/chat/dto/create-message.dto.ts
      - services/api/src/modules/chat/dto/page-context.dto.ts
      - services/api/src/modules/chat/dto/create-session.dto.ts
      - services/api/src/modules/chat/chat.module.ts
    depends_on: [chat-backend-foundation]
    test_spec: |
      controller spec (POST /sessions creates row + binds projectId; GET /sessions/active 24h reuse),
      budget.service preflight 429/allow + postflight atomic bump + UTC midnight day-key rollover,
      sse-events compile-time exhaustiveness check on 11 literals,
      controller e2e — POST /sessions/:id/messages streams text_delta+done, 429 envelope on cap exhausted.

  - id: chat-summarizer-worker
    title: "Conversation summarizer BullMQ worker"
    files:
      - services/api/src/modules/chat/chat.summarizer.processor.ts
      - services/api/src/modules/chat/chat.summarizer.module.ts
      - services/api/src/modules/chat/summarizer-prompt.ts
      - services/api/src/modules/chat/chat.session.service.ts
      - services/api/src/modules/chat/chat.module.ts
    depends_on: [chat-backend-foundation]
    test_spec: |
      processor spec (35-msg session → summarize first 15 + bump usage + idempotent re-run),
      session.service summarizer spec (debounced enqueue at every 10 msgs over threshold).
    constraints:
      - "SUMMARIZER_SYSTEM_PROMPT byte-stable (business_rule 2)"

  - id: chat-frontend-slideover
    title: "Sheet primitive, ChatSlideOver, chat-context registry, Cmd+K, SSE consumer, page wiring"
    files:
      - apps/web/src/components/ui/sheet.tsx
      - apps/web/src/lib/chat-context.tsx
      - apps/web/src/lib/chat-client.ts
      - apps/web/src/hooks/useCmdK.ts
      - apps/web/src/hooks/useChatStream.ts
      - apps/web/src/components/chat/ChatSlideOver.tsx
      - apps/web/src/components/chat/MessageList.tsx
      - apps/web/src/components/chat/ToolCallCard.tsx
      - apps/web/src/components/chat/MessageInput.tsx
      - apps/web/src/components/chat/UsageMeter.tsx
      - apps/web/src/app.tsx
      - apps/web/src/routes/users/$id.tsx
      - apps/web/src/routes/replies/$id.tsx
      - apps/web/src/routes/queue.tsx
      - apps/web/src/routes/analytics.tsx
      - apps/web/src/routes/settings.tsx
    depends_on: []
    test_spec: |
      sheet primitive (right-anchored, Esc closes, no backdrop click-through),
      chat-context (latest registration wins, unmount clears),
      useCmdK (Meta/Ctrl+K toggle, suppressed in input UNLESS slide-over open),
      useChatStream (SSE frame parser, 11 event types, 429 surfaces cap_exceeded),
      ToolCallCard (collapsed default, rowCount badge, citations route to underlying page),
      ChatSlideOver (New chat resets, 429 yellow cap-banner not toast).
    constraints:
      - "Use Luxon for dates (apps/web/src/lib/date-utils.ts)"
      - "shadcn pattern for sheet.tsx (mirror dialog.tsx file shape)"

  - id: chat-prompt-cache-and-e2e
    title: "Prompt-cache hit-rate test + cross-cutting e2e on session lifecycle"
    files:
      - services/api/src/modules/chat/chat.prompt-cache.spec.ts
      - services/api/src/modules/chat/chat.lifecycle.e2e-spec.ts
      - services/api/src/modules/chat/CLAUDE.md
      - services/api/test/anthropic-recorder.test-util.ts
    depends_on: [chat-backend-foundation, chat-sse-controller-budget, chat-summarizer-worker, chat-frontend-slideover]
    test_spec: |
      prompt-cache (turn 1+2 byte-equal system blocks 0/1/2 + tools array; stubbed usage proves ≥30% rate math),
      lifecycle e2e (session create → SSE round-trip → DB verify → 24h reuse via injectable Clock → 25h new session → 429 cap → totalCostMicroUsd reconciled).

execution_order:
  - chat-backend-foundation
  - chat-frontend-slideover
  - chat-sse-controller-budget
  - chat-summarizer-worker
  - chat-prompt-cache-and-e2e

lint_commands:
  - pnpm lint
  - pnpm check-types

test_commands:
  - pnpm --filter ./services/api test
  - pnpm --filter ./apps/web test

test_coverage_pct: 1.0
```
