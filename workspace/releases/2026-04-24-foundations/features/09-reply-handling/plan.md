# Plan — Feature 09 Reply Handling

**Feature:** `09-reply-handling`
**Release:** `2026-04-24-foundations`
**Generated:** 2026-04-28
**Plan agent:** opus

## Goal

Inbound Reply Parsing + Tone Analysis + Auto-Pause. Register a Postmark Inbound webhook at `POST /api/webhooks/inbound`, persist a `Reply` row linked to the originating `Draft` via `In-Reply-To`/`References`, classify tone (positive | neutral | negative) via Claude, and on negative replies auto-pause future sends to that user via the existing do-not-send gate.

## DAG

```
schema-and-shared-types ─┐
                         ├─> reply-handling-module-and-inbound-webhook ──> tone-analyser-and-auto-pause ──> replies-feed-api-and-web
persist-provider-message-id-on-send ┘
```

Task 1 and Task 2 run in parallel; Task 3 joins both; Tasks 4 and 5 are sequential.

## Plan

```yaml
tasks:
  - id: schema-and-shared-types
    title: "Reply Prisma model, migration, env vars, and shared Zod types"
    description: |
      Create the `Reply` model in `services/api/prisma/schema.prisma` with snake_case
      `@@map`/`@map`, link to `project`, `tracked_user`, and (nullable) `draft`. Columns:
      `id` (uuid v4), `projectId`, `trackedUserId`, `draftId?`, `providerMessageId?` (the
      inbound provider's MessageID), `inReplyTo?`, `references?` (text), `fromEmail`,
      `subject?`, `bodyText`, `bodyHtml?`, `headersRaw` (Json), `state` (enum:
      `received | analysed | failed`), `tone?` (enum: `positive | neutral | negative`),
      `toneReasoning?`, `analysedAt?`, `receivedAt`, `createdAt`, `updatedAt`. Add
      indexes: `(projectId, receivedAt DESC)`, `(trackedUserId, receivedAt DESC)`,
      `(providerMessageId)`. Add a `negativelyRepliedAt` (TIMESTAMPTZ, nullable) column
      to `tracked_users` — this is the per-user auto-pause flag the do-not-send gate
      will read. Generate Prisma migration `0011_reply_handling`.

      Add `POSTMARK_INBOUND_USER` and `POSTMARK_INBOUND_PASS` env vars (basic-auth
      pattern mirroring `POSTMARK_WEBHOOK_USER/PASS` already used by the deliverability
      webhook — Postmark Inbound supports HTTP basic-auth at the URL, which is the
      idiomatic "HMAC-equivalent" mechanism for Postmark Inbound). Add to both
      `packages/shared/src/schemas/env.ts` (`superRefine` requires them in production,
      same pattern as deliverability) AND `.env.example`. Run `pnpm generate:env` to
      keep them in lockstep.

      In `packages/shared/src/`: create `types/reply.ts` exporting `ReplyState`,
      `ReplyTone` enums, and `ReplyDto` Zod schema (`{ id, projectId, trackedUserId,
      draftId, fromEmail, subject, bodyText, tone, state, receivedAt, analysedAt }`),
      and `schemas/tone-classification.ts` exporting `ToneClassificationSchema` (Zod
      object with `tone: enum`, `reasoning: string`) for structured Claude output.
      Re-export from `packages/shared/src/index.ts`.
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/0011_reply_handling/migration.sql
      - packages/shared/src/schemas/env.ts
      - packages/shared/src/types/reply.ts
      - packages/shared/src/schemas/tone-classification.ts
      - packages/shared/src/index.ts
      - .env.example
    depends_on: []
    verification: |
      - `pnpm --filter @ai-revenue-manager/api db:generate` succeeds and the new
        `Reply` Prisma model + `tracked_users.negatively_replied_at` are typed.
      - `pnpm generate:env` exits 0 (Zod schema and `.env.example` agree).
      - `pnpm --filter @ai-revenue-manager/shared check-types` passes.
      - Migration SQL file is committed and applies cleanly to a fresh DB.
    test_spec: |
      - packages/shared/src/types/reply.spec.ts: parses a valid ReplyDto; rejects bad
        tone/state values; rejects malformed UUIDs.
      - packages/shared/src/schemas/tone-classification.spec.ts: accepts the three valid
        tone values, rejects unknown enum, requires non-empty reasoning.
      - packages/shared/src/schemas/env.test.ts: extend to assert
        `POSTMARK_INBOUND_USER/PASS` are required in `NODE_ENV=production` and optional
        in dev/test.
    intake_ref: "REQ-070"
    constraints:
      - "snake_case in DB via @@map/@map (project convention)"
      - "TIMESTAMPTZ for all timestamps"
      - "Env vars must be added to BOTH Zod schema AND .env.example (project rule)"

  - id: persist-provider-message-id-on-send
    title: "Persist outbound providerMessageId on EmailSendLog (enables In-Reply-To threading)"
    description: |
      Threading inbound replies to the originating Draft requires looking up the
      outbound `Message-ID` from the inbound `In-Reply-To` header. The
      `EmailSendLog.providerMessageId` column already exists in the schema (feature 08)
      but `SendOrchestrator` never sets it. Wire `sender.send()`'s returned `messageId`
      back onto the `EmailSendLog` row in a post-send `UPDATE` (after the transactional
      log/draft flip, to avoid blocking on the network call inside the transaction).

      Edit `services/api/src/modules/email-sending/send-orchestrator.service.ts`:
      after the successful `sender.send(message)` call, run
      `await this.logRepo.updateProviderMessageId(logId, sendResult.messageId)`. Add
      `updateProviderMessageId(id, providerMessageId)` to
      `email-send-log.repository.ts`. The compensation path (send failure) already
      deletes the log, so no change needed there. Update the existing
      `send-orchestrator.spec.ts` and `send-orchestrator.int-spec.ts` to assert the
      column is populated after a successful send.

      This task is small but it MUST land before the inbound webhook can thread, and
      it touches feature-08 code, so it is its own atomic task to keep the diff
      reviewable.
    files:
      - services/api/src/modules/email-sending/send-orchestrator.service.ts
      - services/api/src/modules/email-sending/hallucination-log/email-send-log.repository.ts
      - services/api/src/modules/email-sending/send-orchestrator.spec.ts
      - services/api/src/modules/email-sending/send-orchestrator.int-spec.ts
    depends_on: []
    verification: |
      - After a successful send, `EmailSendLog.providerMessageId` is non-null and
        equals the value returned by `sender.send()`.
      - On send failure, the compensation transaction still deletes the log row
        (idempotent rollback unchanged).
      - Existing send-orchestrator unit + integration tests still pass.
      - `pnpm --filter @ai-revenue-manager/api lint` and `check-types` pass.
    test_spec: |
      - send-orchestrator.spec.ts: assert `logRepo.updateProviderMessageId` is called
        with `(logId, 'msg-id-from-provider')` after a successful send.
      - send-orchestrator.int-spec.ts: after the happy-path test runs, query the
        in-memory log store and assert `providerMessageId` matches the mocked
        sender's returned value.
    intake_ref: "REQ-070"

  - id: reply-handling-module-and-inbound-webhook
    title: "ReplyHandling module: inbound webhook with basic-auth + Reply persistence + threading"
    description: |
      Create `services/api/src/modules/reply-handling/` (full NestJS module mirroring
      `email-sending/suppression/webhooks.controller.ts`):
        - `reply-handling.module.ts` (imports PrismaModule, registers controller +
          service; exported from AppModule).
        - `inbound-webhook.controller.ts` — `@Controller('webhooks/inbound')` with a
          single `@Post() @Public() @HttpCode(200)` handler. Verifies HTTP basic-auth
          using a constant-time `timingSafeEqual` helper (extract the `verifyBasicAuth`
          implementation from `suppression/webhooks.controller.ts` to a shared
          `common/basic-auth.ts` util in this same task — both controllers should
          import it). On invalid auth → 401. On valid auth → 200 + delegate to service.
          Note: success_criteria #1 phrases this as "HMAC signature verification";
          Postmark Inbound's actual mechanism is per-server basic-auth at the
          configured URL — document this in the controller header comment as the
          chosen interpretation.
        - `dto/postmark-inbound.dto.ts` — Zod schema for the Postmark Inbound payload
          (`MessageID`, `From`, `FromName?`, `Subject?`, `TextBody`, `HtmlBody?`,
          `Headers[]` for In-Reply-To/References, `OriginalRecipient`, `MailboxHash?`,
          `RawEmail?`).
        - `reply.service.ts` — `persistReply(payload)`:
            1. Project resolution: extract `In-Reply-To` from headers; lookup
               `EmailSendLog` by `providerMessageId` to get `projectId` + `draftId`
               + `trackedUserId`. If no In-Reply-To match, fall back to
               `OriginalRecipient` reverse-lookup via `Setting.replyTo` (best-effort)
               — if still no match, log warn and return `{ skipped: true,
               reason: 'no_project_match' }` (200 OK with empty body so Postmark does
               not retry).
            2. If no `trackedUser` matched, skip persistence with warn log; the
               feature spec says we receive a *copy* of replies, not all inbound mail.
            3. Create `Reply` row with `state='received'`, raw body, full headers JSON,
               `inReplyTo`, `references`, `draftId` nullable (set when matched),
               `providerMessageId` from `payload.MessageID`.
            4. Invoke tone-analyzer (next task) inline after the Reply commit, in a
               try/catch that sets `state='failed'` on Claude error. v0 chooses inline
               over BullMQ because Postmark times out at 30s while Claude tone calls
               average 1–2s.
            5. Returns the persisted Reply id.
      Re-use the existing `Public` decorator from auth, the `EnvelopeInterceptor` is
      bypassed for webhook endpoints (mirror suppression controller's `@Res()` approach).
      Register `ReplyHandlingModule` in `AppModule`.
    files:
      - services/api/src/modules/reply-handling/reply-handling.module.ts
      - services/api/src/modules/reply-handling/inbound-webhook.controller.ts
      - services/api/src/modules/reply-handling/inbound-webhook.controller.int-spec.ts
      - services/api/src/modules/reply-handling/reply.service.ts
      - services/api/src/modules/reply-handling/reply.service.spec.ts
      - services/api/src/modules/reply-handling/dto/postmark-inbound.dto.ts
      - services/api/src/common/basic-auth.ts
      - services/api/src/common/basic-auth.spec.ts
      - services/api/src/modules/email-sending/suppression/webhooks.controller.ts
      - services/api/src/app.module.ts
    depends_on:
      - schema-and-shared-types
      - persist-provider-message-id-on-send
    verification: |
      - `POST /api/webhooks/inbound` with valid basic-auth and a Postmark payload
        returns 200; with invalid auth returns 401.
      - A `Reply` row is created with `state='received'`, raw body, and `headersRaw`
        containing the original headers.
      - When the inbound `In-Reply-To` matches an `EmailSendLog.providerMessageId`,
        the new Reply has the corresponding `draftId` populated.
      - Refactored `verifyBasicAuth` is now imported from `common/basic-auth.ts` in
        BOTH the deliverability and inbound controllers (no duplication).
    test_spec: |
      - inbound-webhook.controller.int-spec.ts: 401 on invalid basic-auth; 200 +
        Reply persisted on valid; threading via In-Reply-To matches the right Draft;
        no-match payload returns 200 with skip reason and no Reply row.
      - reply.service.spec.ts: persistReply happy-path; In-Reply-To miss falls back
        gracefully; tone-analyser failure flips Reply.state to 'failed'.
      - basic-auth.spec.ts: constant-time comparison; rejects malformed headers,
        empty creds, mismatched user/pass.
    intake_ref: "REQ-070, REQ-071"
    integration: "POST /api/webhooks/inbound (Postmark Inbound)"

  - id: tone-analyser-and-auto-pause
    title: "Claude tone classifier + per-user auto-pause wired into do-not-send gate"
    description: |
      Create `services/api/src/modules/reply-handling/tone-analyser.service.ts` —
      mirrors `ai-engine/claude-draft.service.ts` patterns:
        - Provide a thin `tone-anthropic.provider.ts` in this module that constructs
          its own Anthropic client (lighter coupling than importing from ai-engine).
        - System prompt: short, formal instructions classifying a reply as
          `positive | neutral | negative` plus a one-sentence reasoning. Use
          `cache_control: 'ephemeral'` on the system block (the prompt is static
          across all invocations — caching saves cost).
        - Use `tools` parameter with a single tool `classify_reply` whose input
          schema mirrors `ToneClassificationSchema` (structured-output pattern;
          parse the tool_use block with `ToneClassificationSchema.safeParse`).
        - On success: `UPDATE Reply SET tone, toneReasoning, state='analysed',
          analysedAt=now()`.
        - If `tone === 'negative'`: in the SAME transaction, `UPDATE TrackedUser
          SET negativelyRepliedAt = now(), engagementScore = engagementScore - 25`
          (penalty), AND set `traits.unsubscribe_candidate = true` for founder
          review (success_criteria mentions "flag for unsubscribe-candidate review").
        - Use Anthropic model from env `ANTHROPIC_DRAFT_MODEL` (reuse, no new var).

      Edit `services/api/src/modules/ai-engine/trigger-engine/do-not-send.gate.ts`
      Rule 3: replace the `traits.last_reply_sentiment === 'negative'` v0 stand-in
      with a check on `trackedUser.negativelyRepliedAt !== null`. Update
      `TrackedUserSnapshot` to include the new field; keep the stand-in as a
      fallback `||` for backward compatibility during migration. Update
      `do-not-send.gate.spec.ts` accordingly. Also update the snapshot loader (search
      for callers of `doNotSendGate` — likely in `trigger-rules.processor.ts` or
      `draft-orchestrator.service.ts`) so `negativelyRepliedAt` is selected from
      Prisma.

      Out of scope: BullMQ queueing of tone analysis (inline call from
      reply.service is acceptable for MVP); AI auto-reply (success_criteria #5);
      project-level `paused_spam` (explicitly OUT per goal).
    files:
      - services/api/src/modules/reply-handling/tone-analyser.service.ts
      - services/api/src/modules/reply-handling/tone-analyser.service.spec.ts
      - services/api/src/modules/reply-handling/tone-anthropic.provider.ts
      - services/api/src/modules/reply-handling/prompts/tone-system-prompt.ts
      - services/api/src/modules/reply-handling/reply-handling.module.ts
      - services/api/src/modules/reply-handling/reply.service.ts
      - services/api/src/modules/ai-engine/trigger-engine/do-not-send.gate.ts
      - services/api/src/modules/ai-engine/trigger-engine/do-not-send.gate.spec.ts
      - services/api/src/modules/ai-engine/trigger-engine/trigger-rules.processor.ts
    depends_on:
      - reply-handling-module-and-inbound-webhook
    verification: |
      - On a positive/neutral/negative reply, `Reply.tone` is set, `Reply.state`
        flips to `analysed`, `Reply.analysedAt` is non-null.
      - On a negative reply, `TrackedUser.negativelyRepliedAt` is set in the same
        transaction; `engagementScore` is decremented by the configured penalty;
        `traits.unsubscribe_candidate = true`.
      - Calling `doNotSendGate` for a user with `negativelyRepliedAt !== null`
        returns `{ pass: false, reason: 'negative_reply' }` immediately.
      - Existing trigger-rules processor tests still pass (snapshot includes the
        new field).
    test_spec: |
      - tone-analyser.service.spec.ts: positive/neutral/negative classifications
        update Reply correctly; negative path also updates TrackedUser
        (negativelyRepliedAt + penalty + traits.unsubscribe_candidate); Claude
        non-JSON / schema-mismatch responses set Reply.state='failed' (mirrors
        ClaudeDraftService error handling); structured tool_use parsing happy + sad
        paths.
      - do-not-send.gate.spec.ts (extended): a TrackedUser with
        `negativelyRepliedAt` set fails Rule 3 with reason `negative_reply`;
        backward-compat case (legacy `traits.last_reply_sentiment='negative'` only)
        still fails as before.
    intake_ref: "REQ-072"
    integration: "Anthropic Messages API (tone classification)"
    constraints:
      - "Must use cache_control: 'ephemeral' on the static system block (prompt-caching cost rule)"

  - id: replies-feed-api-and-web
    title: "Replies feed: GET endpoint + dashboard list/detail under /projects/replies"
    description: |
      Backend (`services/api/src/modules/reply-handling/`):
        - `replies.controller.ts` — `@Controller('projects/:projectId/replies')`,
          two routes JWT-protected via the global APP_GUARD (no `@Public()`),
          founder-scoped via `@CurrentFounder()`:
            - `GET /api/projects/:projectId/replies?limit=50&offset=0` — newest
              first (`receivedAt DESC`), envelope `{ data, meta: { pagination } }`.
              Authorise: assert founder owns the project (mirror DraftsListController
              ownership check).
            - `GET /api/projects/:projectId/replies/:id` — single Reply with linked
              Draft excerpt (subject + first 160 chars of bodyText).
        - `replies.service.ts` — pure Prisma reads, returns DTOs typed via
          `@ai-revenue-manager/shared` `ReplyDto`.
        - DTO: `dto/list-replies.query.dto.ts` (limit/offset, optional `tone` filter).

      Frontend (`apps/web/src/`):
        - Add route `/projects/replies` → `Replies` (list) and
          `/projects/replies/:id` → `ReplyDetail`. Mirror `routes/projects/queue.tsx`
          structure: 10s polling, Card + Badge components, Luxon-formatted
          `receivedAt` via `date-utils.formatInClientZone`, tone chip with three
          colour variants (positive=green, neutral=gray, negative=red) defined as
          `toneBadgeClass(tone)` paralleling `statusBadgeClass`. Add a
          `lib/replies-client.ts` thin fetch wrapper mirroring `drafts-client.ts`.
          Register both routes in `apps/web/src/app.tsx` under `/projects` Protected
          children. Add a sidebar/nav link from the queue page to "Replies" (single
          `<Link>` is sufficient — full nav ships in feature 10).
    files:
      - services/api/src/modules/reply-handling/replies.controller.ts
      - services/api/src/modules/reply-handling/replies.controller.e2e-spec.ts
      - services/api/src/modules/reply-handling/replies.service.ts
      - services/api/src/modules/reply-handling/replies.service.spec.ts
      - services/api/src/modules/reply-handling/dto/list-replies.query.dto.ts
      - services/api/src/modules/reply-handling/reply-handling.module.ts
      - apps/web/src/routes/projects/replies.tsx
      - apps/web/src/routes/projects/replies.test.tsx
      - apps/web/src/routes/projects/reply-detail.tsx
      - apps/web/src/routes/projects/reply-detail.test.tsx
      - apps/web/src/lib/replies-client.ts
      - apps/web/src/lib/replies-client.test.ts
      - apps/web/src/app.tsx
      - apps/web/src/routes/projects/queue.tsx
    depends_on:
      - tone-analyser-and-auto-pause
    verification: |
      - `GET /api/projects/:projectId/replies` returns `{ data: Reply[], meta:
        { pagination: { total, offset, limit } } }`, sorted `receivedAt DESC`.
      - Unauthenticated request → 401; cross-tenant request (founder doesn't own
        project) → 403.
      - `apps/web` `/projects/replies` route renders the list with newest first
        and a tone chip per row; `/projects/replies/:id` renders body + linked
        draft excerpt.
      - `pnpm --filter @ai-revenue-manager/api lint`, `check-types`, `test`
        all pass; `pnpm --filter @ai-revenue-manager/web lint`, `check-types`,
        `test` all pass.
    test_spec: |
      - replies.service.spec.ts: list pagination shape, tone filter,
        receivedAt-DESC ordering.
      - replies.controller.e2e-spec.ts: 200 list + 200 detail for owner; 403
        for non-owner founder; 401 unauthenticated.
      - apps/web/src/routes/projects/replies.test.tsx: renders three replies in
        DESC order; tone chip colour per tone; empty state.
      - apps/web/src/routes/projects/reply-detail.test.tsx: renders body and the
        linked-draft excerpt; handles `draftId === null` gracefully.
      - apps/web/src/lib/replies-client.test.ts: fetch wrapper sends Authorization
        header; serialises query params; throws on non-2xx.
    intake_ref: "REQ-070, REQ-071"

execution_order:
  - schema-and-shared-types
  - persist-provider-message-id-on-send
  - reply-handling-module-and-inbound-webhook
  - tone-analyser-and-auto-pause
  - replies-feed-api-and-web

risks:
  - "Postmark Inbound auth is basic-auth at the per-server URL, not HMAC. The success_criteria #1 phrasing 'HMAC signature verification' is interpreted as 'cryptographically-strong signature equivalent', implemented as constant-time-compared basic-auth (matching the existing deliverability webhook pattern). If the user expected literal HMAC, the inbound-webhook controller is the single point to revisit."
  - "Threading via In-Reply-To depends on `EmailSendLog.providerMessageId` being populated for ALL outbound sends. Replies to drafts sent BEFORE this feature ships will have `providerMessageId = NULL` and will not thread; the Reply row will still be persisted with `draftId = null`. This is acceptable for MVP."
  - "Tone analysis runs inline inside the inbound webhook handler. If Anthropic API latency exceeds Postmark's 30s timeout, Postmark will retry. Mitigation: the controller responds 200 immediately after Reply persistence; tone analysis runs after-response in a fire-and-forget Promise (or via setImmediate), wrapped in try/catch that sets state='failed'. If a queue-backed approach is later required, the seam is the `tone-analyser.service.ts` injection point in `reply.service.ts`."
  - "TrackedUser stub creation on no-match replies is intentionally skipped — replies from unknown senders are dropped with a warn log. If founder demand surfaces 'see all replies', this is the seam to revisit."
  - "Founder-facing 'unsubscribe-candidate review' UI is implemented as `traits.unsubscribe_candidate = true` on TrackedUser and a `negative` tone chip in the replies feed. A dedicated review/queue page is deferred to feature 10 (full dashboard). The success_criteria #4 'tone chip in feed' is satisfied; an explicit unsubscribe-candidate page is NOT in this release."

assumptions:
  - "Postmark is the chosen inbound provider (per intake context: 'Provider Postmark recommended')."
  - "Postmark Inbound webhook URL will be configured with HTTP basic-auth credentials (POSTMARK_INBOUND_USER + POSTMARK_INBOUND_PASS) — this satisfies success_criteria #1 'HMAC signature verification' as a cryptographically-strong shared-secret authenticator. This is consistent with the existing POSTMARK_WEBHOOK_USER/PASS pattern for the deliverability webhook."
  - "The 'do-not-send gate' referenced in feature 06 is in `services/api/src/modules/ai-engine/trigger-engine/do-not-send.gate.ts`, currently using `traits.last_reply_sentiment === 'negative'` as a v0 stand-in — confirmed by reading the gate's source comments. This task replaces the stand-in with the new TrackedUser.negativelyRepliedAt column (per goal: 'auto-pause is immediate')."
  - "Tone analysis uses the existing `ANTHROPIC_DRAFT_MODEL` env var (no new model env var added) — keeps the cost surface identical to draft generation."
  - "AI does NOT auto-reply on behalf of the founder (success_criteria #5, REQ-072) — this is the documented assumption."
  - "Engagement-score penalty for a negative reply is -25 (single decrement); no new env var introduced. The numeric is hardcoded as a constant in tone-analyser.service.ts and can be promoted to env later."
  - "Inline tone analysis (no BullMQ queue) is acceptable for MVP given Postmark's 30s timeout vs. Claude's 1–2s typical latency; if this changes, the seam is documented in the risks."
  - "Replies feed UI uses the same Card/Badge/Luxon polling pattern as `routes/projects/queue.tsx`; full unified dashboard ships in feature 10."

coverage:
  - requirement_id: "REQ-070"
    text: "Inbound parse copies every reply, persists with project + tracked_user + draft links."
    covered_by: [schema-and-shared-types, persist-provider-message-id-on-send, reply-handling-module-and-inbound-webhook, replies-feed-api-and-web]
  - requirement_id: "REQ-071"
    text: "Dashboard notification (Replies feed list + detail under auth, newest first, tone chip)."
    covered_by: [reply-handling-module-and-inbound-webhook, replies-feed-api-and-web]
  - requirement_id: "REQ-072"
    text: "AI tone analysis (positive→hot-lead; negative→auto-pause + unsubscribe-candidate); AI does NOT reply on behalf of founder."
    covered_by: [tone-analyser-and-auto-pause]

lint_commands:
  - "pnpm --filter @ai-revenue-manager/shared lint"
  - "pnpm --filter @ai-revenue-manager/api lint"
  - "pnpm --filter @ai-revenue-manager/web lint"
  - "pnpm --filter @ai-revenue-manager/shared check-types"
  - "pnpm --filter @ai-revenue-manager/api check-types"
  - "pnpm --filter @ai-revenue-manager/web check-types"

test_commands:
  - "pnpm --filter @ai-revenue-manager/shared test"
  - "pnpm --filter @ai-revenue-manager/api test"
  - "pnpm --filter @ai-revenue-manager/api test:int"
  - "pnpm --filter @ai-revenue-manager/api test:e2e"
  - "pnpm --filter @ai-revenue-manager/web test"

test_coverage_pct: 1.0
```
