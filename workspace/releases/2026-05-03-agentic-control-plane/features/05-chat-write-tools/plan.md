# Plan — Feature 05: chat-write-tools

Generated: 2026-05-04 by orchestrator inline (no opus plan agent — architecture picture was clear from feature.yaml + intake reports).

## Strategy

5 sequential tasks. Foundation is the real Redis-backed ConfirmationStore (replacing NoopConfirmationStore from feature 02) + ChatModelRouter for Sonnet promotion. Then the 10 write tools (bulk handlers + cohort estimator). Then chat integration (confirmation SSE event + POST /confirmations + model_switched event). Then MCP write surface. Then frontend confirmation banner + e2e.

| # | Task | Tree | Depends |
|---|---|---|---|
| 1 | confirmation-store-and-model-router | services/api/src/modules/chat/{confirmation,model-router}/* | — |
| 2 | write-tools | services/api/src/modules/chat/tools/* | 1 |
| 3 | chat-confirmation-flow | services/api/src/modules/chat/{controller,orchestrator}.ts + DTOs | 2 |
| 4 | mcp-write-tool-surface | services/mcp + services/api/src/modules/mcp-loopback | 3 |
| 5 | frontend-confirmation-banner-and-e2e | apps/web/src/components/chat + e2e | 4 |

## Key constraints baked in

- **NoopConfirmationStore replaced by RedisConfirmationStore** — feature 02 declared the interface; this feature implements it (60s TTL via Redis EXPIRE, single-use via GETDEL atomic, HMAC `<random>.<hmac>` token format with secret from env)
- **ChatModelRouter** — promotes session from Haiku 4.5 → Sonnet 4.7 on first detected write tool need; emits `model_switched` SSE event (already declared in the union from feature 03)
- **MAX_BULK_OPERATIONS = 200** hard cap on cohort writes; cohort estimator returns `cohort_too_large` if exceeded
- **AgentAction beforeState/afterState** captured in same prisma.$transaction as the mutation (atomic — already enforced by feature 01 schema)
- **Tools registered in `packages/mcp-tools` registry** — both chat (in-process) and MCP (loopback) executors get them automatically per the shared-registry decision
- **MCP confirmation flow** — same protocol; Claude Desktop surfaces the confirmation banner via MCP `elicitation/create` (or, if SDK doesn't support, via a `confirmation_required` tool result that asks the user to re-call with the token)
- **Tools (10):** af_pause_user, af_resume_user, af_edit_draft, af_approve_draft, af_skip_draft, af_postpone_draft, af_change_settings, af_send_test_email, af_revoke_api_key, af_pause_project, af_resume_project — all `destructive: true`, `confirmationRequired: true`

## Verification commands

- Lint + types: `pnpm lint`, `pnpm check-types`
- Tests: `pnpm --filter ./services/api test`, `pnpm --filter ./apps/web test`, `pnpm --filter @ai-followups/mcp test`

---

```yaml
# plan output
tasks:
  - id: confirmation-store-and-model-router
    title: "Redis-backed ConfirmationStore + ChatModelRouter (Haiku → Sonnet promotion)"
    files:
      - services/api/src/modules/chat/confirmation/redis-confirmation-store.ts
      - services/api/src/modules/chat/confirmation/redis-confirmation-store.spec.ts
      - services/api/src/modules/chat/confirmation/confirmation.module.ts
      - services/api/src/modules/chat/model-router/chat-model-router.service.ts
      - services/api/src/modules/chat/model-router/chat-model-router.service.spec.ts
      - services/api/src/modules/chat/chat.module.ts  # MODIFY
      - packages/shared/src/schemas/env.ts  # MODIFY (CONFIRMATION_HMAC_SECRET, ANTHROPIC_CHAT_MODEL_SONNET)
      - .env.example
    depends_on: []
    constraints:
      - "Single-use atomic via Redis GETDEL; HMAC verified before delete to prevent guess-and-delete"
      - "60s default TTL; per-call override allowed"

  - id: write-tools
    title: "10 destructive write tools + cohort estimator + AgentAction integration"
    files:
      - services/api/src/modules/chat/tools/af-pause-user.tool.ts
      - services/api/src/modules/chat/tools/af-resume-user.tool.ts
      - services/api/src/modules/chat/tools/af-edit-draft.tool.ts
      - services/api/src/modules/chat/tools/af-approve-draft.tool.ts
      - services/api/src/modules/chat/tools/af-skip-draft.tool.ts
      - services/api/src/modules/chat/tools/af-postpone-draft.tool.ts
      - services/api/src/modules/chat/tools/af-change-settings.tool.ts
      - services/api/src/modules/chat/tools/af-send-test-email.tool.ts
      - services/api/src/modules/chat/tools/af-revoke-api-key.tool.ts
      - services/api/src/modules/chat/tools/af-pause-project.tool.ts
      - services/api/src/modules/chat/tools/af-resume-project.tool.ts
      - services/api/src/modules/chat/tools/cohort-estimator.ts
      - services/api/src/modules/chat/tools/__tests__/*.spec.ts
      - services/api/src/modules/chat/tool-definitions.ts  # MODIFY (register the 10 new tools alphabetically)
    depends_on: [confirmation-store-and-model-router]
    constraints:
      - "Cohort writes refuse if estimated impact > 200 with code cohort_too_large"
      - "AgentAction beforeState/afterState in same prisma.$transaction as mutation"
      - "All tools destructive: true, confirmationRequired: true"

  - id: chat-confirmation-flow
    title: "Chat orchestrator confirmation SSE event + POST /confirmations endpoint + model_switched event"
    files:
      - services/api/src/modules/chat/chat.orchestrator.ts  # MODIFY
      - services/api/src/modules/chat/chat.controller.ts  # MODIFY (POST /sessions/:id/confirmations)
      - services/api/src/modules/chat/dto/confirm-action.dto.ts
      - services/api/src/modules/chat/chat.controller.spec.ts  # MODIFY
      - services/api/src/modules/chat/chat.controller.e2e-spec.ts  # MODIFY
    depends_on: [write-tools]
    constraints:
      - "Tool registry enforces confirmation BEFORE handler runs"

  - id: mcp-write-tool-surface
    title: "Add 10 write tools to services/mcp + loopback acceptance for confirmations"
    files:
      - services/mcp/src/tools/index.ts  # MODIFY (register 10 write tools)
      - services/mcp/src/tools/af-*.tool.ts  # CREATE (10 new tool defs, mirror parity)
      - services/mcp/src/tools/tools-parity.spec.ts  # MODIFY
      - services/api/src/modules/mcp-loopback/mcp-loopback.controller.ts  # MODIFY (accept idempotencyKey + confirmationToken in body)
      - services/api/src/modules/mcp-loopback/mcp-loopback.service.ts  # MODIFY (verify token before tool dispatch)
    depends_on: [chat-confirmation-flow]

  - id: frontend-confirmation-banner-and-e2e
    title: "Yellow confirmation banner + model_switched render + e2e pause_user round-trip"
    files:
      - apps/web/src/components/chat/ConfirmationBanner.tsx
      - apps/web/src/components/chat/ConfirmationBanner.test.tsx
      - apps/web/src/components/chat/ChatSlideOver.tsx  # MODIFY
      - apps/web/src/components/chat/MessageList.tsx  # MODIFY (render model_switched as small label)
      - apps/web/src/lib/chat-client.ts  # MODIFY (postConfirmation helper)
      - apps/web/src/components/chat/ChatSlideOver.test.tsx  # MODIFY
      - services/api/src/modules/chat/chat.write-tools.e2e-spec.ts  # CREATE (full pause_user round-trip)
    depends_on: [mcp-write-tool-surface]

execution_order:
  - confirmation-store-and-model-router
  - write-tools
  - chat-confirmation-flow
  - mcp-write-tool-surface
  - frontend-confirmation-banner-and-e2e

lint_commands: [pnpm lint, pnpm check-types]
test_commands:
  - pnpm --filter ./services/api test
  - pnpm --filter ./apps/web test
  - pnpm --filter @ai-followups/mcp test
test_coverage_pct: 1.0
```
