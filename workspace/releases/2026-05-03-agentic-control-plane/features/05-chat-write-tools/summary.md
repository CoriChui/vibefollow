# Summary — Feature 05: chat-write-tools

**Status:** completed — 2026-05-04
**Branch:** feature/05-chat-write-tools (merged to main)

## Goal

Add 11 destructive write tools to chat + MCP surfaces, gated by HMAC-signed single-use confirmation tokens. Sonnet 4.7 takes over from Haiku on first write-tool need. Every write logs AgentAction beforeState/afterState atomically with the mutation.

## Success criteria — all 8 PASS

(See verification.md for full evidence per criterion.)

## Tasks (5 — all completed sequentially)

| # | Task | Commit |
|---|---|---|
| 1 | confirmation-store-and-model-router | 37417c0 |
| 2 | write-tools (11 tools + AgentActionWriter + cohort estimator) | aee1552 |
| 3 | chat-confirmation-flow (orchestrator + POST /confirmations + model_switched) | 0469389 |
| 4 | mcp-write-tool-surface (11 MCP defs + loopback confirmation gate) | 4fb591d |
| 5 | frontend-confirmation-banner-and-e2e | 8d79a3b |

## Public surfaces delivered

**Backend:**
- `RedisConfirmationStore` (HMAC-signed `random.hmac` tokens, 60s TTL via Redis EX, atomic single-use via GETDEL) replacing NoopConfirmationStore from feature 02
- `ChatModelRouterService` (Haiku → Sonnet 4.7 promotion on write-tool detection)
- `AgentActionWriter` (single $transaction wraps beforeStateLoader + mutator + agentAction.create)
- `cohort-estimator.ts` (MAX_BULK_OPERATIONS = 200, throws `CohortTooLargeError` with code `cohort_too_large`)
- 11 write tools: `af_pause_user`, `af_resume_user`, `af_edit_draft`, `af_approve_draft`, `af_skip_draft`, `af_postpone_draft`, `af_change_settings`, `af_send_test_email`, `af_revoke_api_key`, `af_pause_project`, `af_resume_project`
- POST `/api/chat/sessions/:id/confirmations` endpoint
- Updated `chat.orchestrator.ts` two-call confirmation flow: first call creates token + emits `confirmation_required` SSE event; second call (with `confirmationToken` in args) consumes token + invokes handler
- Updated `mcp-loopback.service.ts` with same confirmation gate; `mcp-loopback.controller.ts` accepts `confirmationToken` in body

**Frontend:**
- `ConfirmationBanner.tsx` (yellow banner, human-friendly action label, Confirm/Cancel)
- `ChatSlideOver.tsx` integration: renders banner above MessageInput, posts confirmation, sends "Yes proceed" follow-up
- `MessageList.tsx`: renders `model_switched` events as inline italic labels
- `chat-client.ts` `postConfirmation()` helper
- `useChatStream` reducer: PendingConfirmation state, model_switched label, clearConfirmation

**`services/mcp/`:**
- 11 write tool defs (transport-layer stubs; handlers throw Loopback)
- `tools/index.ts` exports all 15 tools
- `tools-parity.spec.ts` extended to all 15 (discriminated-union tools use structural compare)

## New env vars

- `CONFIRMATION_HMAC_SECRET` (min 32 chars, required) — added to env schema
- `ANTHROPIC_CHAT_MODEL_SONNET` (default `claude-sonnet-4-7-20250929`)

## Architectural decisions

- **HMAC token format `<random>.<hmac>`** — HMAC verified via `timingSafeEqual` BEFORE Redis GETDEL to prevent guess-and-delete attacks
- **Two-call confirmation flow** — first call returns confirmation_required SSE; second call (with `confirmationToken` field in args) executes. Same protocol on chat (SSE) and MCP (JSON envelope).
- **Frontend confirmation flow:** banner → POST /confirmations (returns confirmed:true) → user posts a follow-up message ("Yes please proceed") → orchestrator sees fresh user turn, LLM re-calls tool with token. No synthetic server-side message.
- **Sonnet promotion** is stateless via `ChatModelRouterService` — orchestrator detects via `detectWriteToolNeed` (checks message history for tool_use blocks of destructive/confirmationRequired tools)
- **Cohort cap = 200** hard ceiling on bulk write tools; cohort estimator runs BEFORE mutation; rejection returns structured error envelope
- **AgentAction transactional logging** via `AgentActionWriter` ensures atomicity — if mutator throws, no audit row created
- **Tool schema parity** between services/api (chat) and services/mcp — discriminated-union tools (af_pause_user, af_resume_user) use structural compare in parity spec
- **af_send_test_email is a stub** — EmailSendingModule not yet wired into ChatModule (flagged for follow-up)

## Test counts

- Backend: 934 → ~960+ (+37 from T2, more from T3/T4)
- Web: 331 (was 322 after feature 04, +9)
- MCP: 117 (was 75 after feature 04, +42)

## Notes for downstream features

- **Feature 09 (trigger rules as data)** — registers a natural-language → JSON predicate compiler tool; uses confirmation flow if rule writes/edits.
- **Feature 11 (audiences)** — uses AudiencePredicateSchema; sequence stepper writes via `AgentActionWriter` if needed.
- **af_send_test_email follow-up** — wire EmailSendingModule into ChatModule when feature 06/07 lands brand-capture + template generation.
