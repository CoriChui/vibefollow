# Plan — feature 08-email-sending-and-hallucination-log

**Feature:** Delegated SMTP Send (AES-256 creds, RFC 8058 unsubscribe, suppression, hallucination log)
**Release:** 2026-04-24-foundations
**Generated:** 2026-04-28T12:42:00Z
**Plan model:** opus
**Worktree:** `../.ai-followups-worktrees/08-email-sending-and-hallucination-log`
**Branch:** `feature/08-email-sending-and-hallucination-log`
**branch_point:** `d52e3ef4869c9f96ceb952bd37ba1fced0c6fd81`

## Decomposition summary

5 tasks. DAG: `A` and `B` are independent leaves; `C` depends on `B`; `D` depends on `B + C`; `E` depends on `A + B + C + D`.

```
A (crypto)         B (schema migration)
                       │
                       ▼
                   C (suppression + bounce webhook)
                       │
                       ▼
                   D (HMAC unsubscribe tokens + public POST endpoint)
                       │
A ─────────────────────┴──▶  E (SendOrchestrator + Postmark adapter
                                   + transactional EmailSendLog
                                   + deadline-processor wiring
                                   + test-send endpoint)
```

All 8 success criteria + 5 business rules covered. `test_coverage_pct: 1.0` — every task has a `test_spec`.

```yaml
# plan output
tasks:
  - id: A
    title: "AES-256-GCM envelope crypto helper"
    description: |
      Create services/api/src/common/crypto/ with a CryptoModule + CryptoService
      implementing encrypt(plaintext: string) -> Buffer and
      decrypt(ciphertext: Buffer) -> string using AES-256-GCM. Layout:
      [12-byte IV][16-byte authTag][ciphertext]. Reads ENCRYPTION_KEY (64-hex,
      already validated in env schema) via NestJS ConfigService. decrypt() MUST
      throw on tamper (auth-tag verification failure) and on malformed input.
      Provider-exported so other modules can inject. No logging of plaintext
      or key material; pino redaction list updated only if needed.
    files:
      - services/api/src/common/crypto/crypto.module.ts
      - services/api/src/common/crypto/crypto.service.ts
      - services/api/src/common/crypto/crypto.service.spec.ts
    depends_on: []
    intake_ref: [REQ-080]
    constraints:
      - "SMTP credentials encrypted AES-256 at rest, masked in UI, never logged."
    integration: null
    verification:
      success_criteria_closed: [1]
      observable:
        - "encrypt(x) → decrypt(...) round-trips to x for arbitrary UTF-8 strings"
        - "Flipping any byte of ciphertext, IV, or authTag causes decrypt() to throw"
        - "Missing/short ENCRYPTION_KEY surfaces a clear configuration error at module init"
        - "Plaintext SMTP password never appears in pino log output during encrypt/decrypt"
    test_spec:
      - path: services/api/src/common/crypto/crypto.service.spec.ts
        covers: |
          Round-trip encrypt/decrypt for ASCII + multibyte UTF-8 + empty string;
          tamper detection (byte-flip in IV / authTag / ciphertext each rejected);
          deterministic output length; ENCRYPTION_KEY length validation; ensures
          plaintext is not present in any logger output.

  - id: B
    title: "Prisma migration 0010 — EmailSendLog + Suppression models"
    description: |
      Add migration services/api/prisma/migrations/0010_email_send_log_and_suppression
      and update services/api/prisma/schema.prisma with two new models:
        - EmailSendLog (id, projectId, draftId UNIQUE, trackedUserId, toEmail,
          status enum: sent|delivered|opened|clicked|bounced|complained
          (only `sent` is written this release; rest declared for forward-compat),
          prompt JsonB, retrievedChunks JsonB, llmReasoning String,
          confidenceScore Float, providerMessageId String?, sentAt timestamptz,
          createdAt). Indexes (projectId, sentAt) and (trackedUserId, sentAt).
          1:1 to Draft via @unique draftId.
        - Suppression (id, projectId, emailLower citext, status enum:
          unsubscribe|hard_bounce|complaint|manual, source String?, reason
          String?, createdAt). @@unique([projectId, emailLower]) for idempotency
          and pre-send-gate fast lookup; @@index([projectId, createdAt]).
      Also add `email_send_log_status` and `suppression_status` enums.
      Regenerate Prisma client; do not modify pre-existing models beyond
      adding the back-relations on Draft, Project, TrackedUser.
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/0010_email_send_log_and_suppression/migration.sql
    depends_on: []
    intake_ref: [REQ-061, REQ-062, REQ-063, REQ-101]
    constraints:
      - "Every outbound email MUST be logged with full decision context (prompt + KB retrievals + reasoning + confidence) before send."
      - "Unsubscribe is permanent: once set, no future email to that user, ever."
      - "Hard bounces auto-add to suppression list."
    integration: null
    verification:
      success_criteria_closed: [4, 5, 6]
      observable:
        - "prisma migrate diff is clean against the new schema; client compiles"
        - "Suppression composite unique on (projectId, emailLower) enforces idempotency at DB layer"
        - "EmailSendLog.draftId is unique (one log per draft) and cascade-related to Draft"
        - "All status enum values exist in DB so future webhook branches don't need a schema bump"
    test_spec:
      - path: services/api/src/modules/email-sending/persistence.int-spec.ts
        covers: |
          Integration test using real Postgres: inserts EmailSendLog tied to an
          existing Draft (1:1 enforcement); duplicate Suppression insert on same
          (projectId, emailLower) raises P2002; citext casing collision
          (Foo@x.com vs foo@x.com) treated as one row; cascade delete of Project
          removes dependent Suppression and EmailSendLog rows.

  - id: C
    title: "Suppression service + Postmark hard-bounce webhook"
    description: |
      Create services/api/src/modules/email-sending/suppression/ with
      SuppressionRepository (thin Prisma wrapper), SuppressionService exposing:
        - isSuppressed(projectId, email): Promise<boolean>  (lowercases input)
        - suppress({ projectId, email, status, source?, reason? }): idempotent
          (catches P2002 → returns existing row).
      Add WebhooksController (route POST /api/webhooks/deliverability) handling
      Postmark JSON payloads. Verifies request via Postmark basic-auth header
      (read POSTMARK_WEBHOOK_USER / POSTMARK_WEBHOOK_PASS env vars; ADD them
      to BOTH packages/shared/src/schemas/env.ts AND .env.example).
      Branches on RecordType:
        - "HardBounce" / "SpamComplaint" → SuppressionService.suppress(..., status='hard_bounce' | 'complaint')
        - any other RecordType (Open, Click, Delivery, SoftBounce, etc.) → 200 OK no-op
      Endpoint is public (decorated with auth's @Public()); writes scoped by
      Project via Postmark Metadata.projectId attached by SendOrchestrator
      (Task E); if missing, return 200 + log warning (do not 4xx — Postmark
      would retry forever).
    files:
      - services/api/src/modules/email-sending/suppression/suppression.module.ts
      - services/api/src/modules/email-sending/suppression/suppression.service.ts
      - services/api/src/modules/email-sending/suppression/suppression.repository.ts
      - services/api/src/modules/email-sending/suppression/webhooks.controller.ts
      - services/api/src/modules/email-sending/suppression/suppression.service.spec.ts
      - services/api/src/modules/email-sending/suppression/webhooks.controller.int-spec.ts
      - packages/shared/src/schemas/env.ts
      - .env.example
    depends_on: [B]
    intake_ref: [REQ-063, REQ-100]
    constraints:
      - "Hard bounces auto-add to suppression list."
      - "Unsubscribe is permanent: once set, no future email to that user, ever."
    integration: "POST /api/webhooks/deliverability"
    verification:
      success_criteria_closed: [4, 5]
      observable:
        - "isSuppressed returns true for a freshly inserted row regardless of email casing"
        - "suppress() called twice with same (projectId, email) results in one DB row"
        - "POST /api/webhooks/deliverability with HardBounce payload + valid auth → 200 + Suppression row"
        - "Same call without/invalid auth → 401"
        - "RecordType=Delivery → 200 + zero Suppression rows written"
    test_spec:
      - path: services/api/src/modules/email-sending/suppression/suppression.service.spec.ts
        covers: |
          isSuppressed lower-cases input; suppress() idempotency path returns
          existing row on P2002; suppress() rejects invalid status enum.
      - path: services/api/src/modules/email-sending/suppression/webhooks.controller.int-spec.ts
        covers: |
          End-to-end POST /api/webhooks/deliverability with real Postmark
          fixture payloads (HardBounce, SpamComplaint, Delivery, Open). Auth
          header verification (valid/invalid/missing). Idempotency on duplicate
          delivery of same Postmark webhook. Public route — no JWT required.

  - id: D
    title: "HMAC unsubscribe tokens + public one-click endpoint"
    description: |
      Create services/api/src/modules/email-sending/unsubscribe/ with
      UnsubscribeTokenService (sign({ projectId, email, draftId? }) → opaque
      base64url string; verify(token) → claims | throws). Implementation:
      HMAC-SHA256 over JSON canonical claim set, then base64url(claims).base64url(sig).
      Reads UNSUBSCRIBE_HMAC_SECRET (NEW env var, min 32 chars) and
      UNSUBSCRIBE_PUBLIC_URL_BASE (NEW env var, used to build the
      List-Unsubscribe URL and the footer link). BOTH new vars MUST be added
      to packages/shared/src/schemas/env.ts AND .env.example.

      UnsubscribeController (route POST /api/unsubscribe/:token) — decorated
      with auth's @Public() so JWT guard skips it. RFC 8058 one-click:
      accepts POST with body `List-Unsubscribe=One-Click`. Verifies token,
      calls SuppressionService.suppress({ ..., status='unsubscribe' }),
      returns 200 with a short HTML/JSON confirmation. Idempotent — repeated
      POSTs with the same token return 200 with no error.
      Also expose a buildUnsubscribeUrl(claims) helper that the SendOrchestrator
      (Task E) uses for the List-Unsubscribe header AND the footer link.
    files:
      - services/api/src/modules/email-sending/unsubscribe/unsubscribe.module.ts
      - services/api/src/modules/email-sending/unsubscribe/unsubscribe-token.service.ts
      - services/api/src/modules/email-sending/unsubscribe/unsubscribe.controller.ts
      - services/api/src/modules/email-sending/unsubscribe/unsubscribe-token.service.spec.ts
      - services/api/src/modules/email-sending/unsubscribe/unsubscribe.controller.int-spec.ts
      - packages/shared/src/schemas/env.ts
      - .env.example
    depends_on: [B, C]
    intake_ref: [REQ-062, REQ-100]
    constraints:
      - "Every email includes List-Unsubscribe + List-Unsubscribe-Post (RFC 8058) headers AND a footer unsubscribe link."
      - "Unsubscribe is permanent: once set, no future email to that user, ever."
    integration: "POST /api/unsubscribe/{token}"
    verification:
      success_criteria_closed: [2, 3]
      observable:
        - "sign(claims) → verify() returns the same claims object"
        - "Mutating any byte of token / signature → verify() throws"
        - "Foreign HMAC secret → verify() throws"
        - "POST /api/unsubscribe/{valid-token} (no JWT) → 200 + Suppression row with status='unsubscribe'"
        - "POST same token a second time → 200, still exactly one Suppression row"
        - "POST /api/unsubscribe/{tampered-token} → 400/401"
    test_spec:
      - path: services/api/src/modules/email-sending/unsubscribe/unsubscribe-token.service.spec.ts
        covers: |
          Round-trip sign/verify; tamper detection on payload + signature;
          rejection on wrong HMAC secret; canonical-JSON ordering invariance.
      - path: services/api/src/modules/email-sending/unsubscribe/unsubscribe.controller.int-spec.ts
        covers: |
          POST /api/unsubscribe/:token public access (no Authorization header
          required); RFC 8058 one-click body shape accepted; Suppression row
          inserted with status='unsubscribe'; idempotent on repeat call;
          invalid/tampered token returns error envelope.

  - id: E
    title: "SendOrchestrator + Postmark adapter + transactional EmailSendLog + deadline wiring + test-send endpoint"
    description: |
      Create services/api/src/modules/email-sending/ root with:
        - EmailSender port (interface): send({ to, from, replyTo?, subject, html, text, headers, metadata }): Promise<{ messageId }>
        - PostmarkEmailSender implementing the port (uses POSTMARK_SERVER_TOKEN);
          attaches Metadata.projectId so the deliverability webhook (Task C) can
          route bounces back to a project.
        - SmtpTransportBuilder: given Setting.smtpCredentialsEncrypted (Bytes),
          calls CryptoService.decrypt() (Task A), builds a per-project
          Nodemailer transport, returns a NodemailerEmailSender bound to it.
          Cached per (projectId, settingsUpdatedAt) within request scope.
        - EmailRendererService: injects List-Unsubscribe + List-Unsubscribe-Post
          headers (One-Click) using the URL from
          UnsubscribeTokenService.buildUnsubscribeUrl (Task D), AND appends a
          footer unsubscribe link to both html + text bodies. Send is REJECTED
          (throws) if either headers or footer cannot be produced — fail-closed.
        - SendOrchestrator.sendDraft(draftId): the core flow:
            1. Load Draft + TrackedUser + Project + Setting in one query.
            2. Pre-send gate: SuppressionService.isSuppressed(projectId, email).
               If true: in a single tx, set Draft.status='skipped' +
               Draft.skippedAt=now (no EmailSendLog write); return early.
            3. Pick sender: per-project SmtpTransport if Setting.smtpCredentialsEncrypted
               present, else Postmark fallback.
            4. Render body via EmailRendererService (headers + footer required).
            5. Open Prisma $transaction:
                 a. EmailSendLog.create({ prompt, retrievedChunks, llmReasoning,
                    confidenceScore, sentAt: now, status: 'sent', draftId, ... })
                 b. Draft.update → status auto_sent (or approved when caller is
                    the founder-action path), sentAt=now.
            6. AFTER tx commits, call sender.send(...). On send failure: write
               compensating Draft.update back to original status + delete
               EmailSendLog row — log error and rethrow. (Belt-and-suspenders
               ordering: tx commits BEFORE network call so we never have a sent
               email with no log; compensation on send failure preserves
               correctness when SMTP rejects.)
        - DraftsDeadlineProcessor wiring: modify the existing processor in
          services/api/src/modules/drafts/drafts-deadline.processor.ts to
          inject SendOrchestrator and call sendDraft(id) for each due draft
          instead of the current bare-status-flip.
        - TestEmailController: POST /api/projects/:id/settings/test-email
          (JWT-guarded, founder-owned via existing project-ownership guard).
          Decrypts SMTP creds, sends a hard-coded "AI Revenue Manager — SMTP
          test" message via Nodemailer, returns success/failure. NEVER writes
          EmailSendLog (out-of-band test flow).
        - Register EmailSendingModule (and re-exported sub-modules from B/C/D)
          in services/api/src/app.module.ts.
        - Add EMAIL_FROM_FALLBACK env var (used when Setting.fromAddress is
          null) to BOTH packages/shared/src/schemas/env.ts AND .env.example.
    files:
      - services/api/src/modules/email-sending/email-sending.module.ts
      - services/api/src/modules/email-sending/email-sender.port.ts
      - services/api/src/modules/email-sending/postmark-email-sender.ts
      - services/api/src/modules/email-sending/smtp-transport-builder.ts
      - services/api/src/modules/email-sending/email-renderer.service.ts
      - services/api/src/modules/email-sending/send-orchestrator.service.ts
      - services/api/src/modules/email-sending/test-email.controller.ts
      - services/api/src/modules/email-sending/hallucination-log/email-send-log.repository.ts
      - services/api/src/modules/email-sending/send-orchestrator.spec.ts
      - services/api/src/modules/email-sending/send-orchestrator.int-spec.ts
      - services/api/src/modules/email-sending/email-renderer.service.spec.ts
      - services/api/src/modules/email-sending/test-email.controller.int-spec.ts
      - services/api/src/modules/drafts/drafts-deadline.processor.ts
      - services/api/src/app.module.ts
      - packages/shared/src/schemas/env.ts
      - .env.example
    depends_on: [A, B, C, D]
    intake_ref: [REQ-061, REQ-062, REQ-063, REQ-064, REQ-080, REQ-101]
    constraints:
      - "SMTP credentials encrypted AES-256 at rest, masked in UI, never logged."
      - "Every outbound email MUST be logged with full decision context (prompt + KB retrievals + reasoning + confidence) before send."
      - "Every email includes List-Unsubscribe + List-Unsubscribe-Post (RFC 8058) headers AND a footer unsubscribe link."
      - "Unsubscribe is permanent: once set, no future email to that user, ever."
    integration: "SMTP outbound"
    verification:
      success_criteria_closed: [1, 2, 4, 6, 7, 8]
      observable:
        - "sendDraft on suppressed recipient: zero EmailSendLog rows; Draft.status='skipped'; Draft.skippedAt set; sender.send NEVER called"
        - "sendDraft happy path: EmailSendLog row + Draft.status='auto_sent' both visible only after tx commit (verified via interleaving) — neither without the other"
        - "Forced sender.send() failure: EmailSendLog row removed and Draft.status reverted to original — DB ends in pre-send state"
        - "Outbound message captured by Postmark/Nodemailer mock includes List-Unsubscribe AND List-Unsubscribe-Post headers AND footer link in both html + text bodies"
        - "Renderer fails closed: removing the unsubscribe URL from claims source causes sendDraft to throw before the transaction opens"
        - "DraftsDeadlineProcessor invokes SendOrchestrator.sendDraft for due drafts (verified via processor int-spec)"
        - "POST /api/projects/:id/settings/test-email succeeds with valid encrypted creds; rejects when caller is not project owner"
        - "EmailSendingModule registered in app.module.ts (boot smoke test passes)"
    test_spec:
      - path: services/api/src/modules/email-sending/send-orchestrator.spec.ts
        covers: |
          Pure-unit coverage of the orchestrator with mocked Prisma + Suppression
          + sender: suppressed→skipped path; unsuppressed happy-path call order;
          sender failure → compensation; missing unsubscribe URL aborts before tx.
      - path: services/api/src/modules/email-sending/email-renderer.service.spec.ts
        covers: |
          Renders both List-Unsubscribe and List-Unsubscribe-Post=One-Click
          headers; injects footer in both html + text variants; throws when URL
          builder returns falsy.
      - path: services/api/src/modules/email-sending/send-orchestrator.int-spec.ts
        covers: |
          Real Postgres + mocked Postmark adapter: full happy-path tx atomicity
          (EmailSendLog and Draft mutations either both commit or neither);
          send-failure compensation rolls back Draft and removes EmailSendLog;
          deadline-processor → orchestrator wiring delivers a fixture draft.
      - path: services/api/src/modules/email-sending/test-email.controller.int-spec.ts
        covers: |
          POST /api/projects/:id/settings/test-email — JWT required; ownership
          enforced (foreign founder → 403); successful send returns 200;
          decrypt failure (corrupt creds) returns 4xx error envelope; no
          EmailSendLog row written.

execution_order: [A, B, C, D, E]

risks:
  - "Race between deadline-processor BullMQ job retry and the send compensation path could double-send if the worker crashes after sender.send() succeeds but before any compensation logic. Mitigated by EmailSendLog presence-check + Draft.status check at the top of sendDraft for idempotency on retries."
  - "Postmark webhook signature verification — repo currently has POSTMARK_INBOUND_TOKEN but the outbound deliverability webhook uses basic-auth (Postmark Servers › Webhooks › HTTP basic auth). Adding two new env vars; if user prefers signed-header verification, code path needs adjustment."
  - "Migration 0010 introduces citext on Suppression.emailLower — citext extension is already enabled in 0001_init's datasource, but verify the migration SQL CREATE TABLE uses CITEXT type, not just lower() index."
  - "Per-project Nodemailer transport is created on every send; under load this is wasteful. A simple in-process LRU keyed by (projectId, settingsUpdatedAt) is included in Task E but cache invalidation on Setting update is best-effort."
  - "EmailSendLog.draftId is unique (1:1 with Draft) — this means re-sending the SAME draft (e.g. founder presses 'send again') would violate the unique constraint. Acceptable for this release because Draft state machine has no 're-send' transition; documented as a forward-compat concern."
  - "RFC 8058 strictly requires HTTPS for the List-Unsubscribe URL. UNSUBSCRIBE_PUBLIC_URL_BASE must be validated as https:// in env schema (production)."

assumptions:
  - "ENCRYPTION_KEY is already stored as 64 hex chars (32 bytes) per existing env schema; Task A treats it as such with no ambiguity."
  - "The orchestrator opens a Prisma $transaction for the EmailSendLog write + Draft.status flip and commits BEFORE the network call to Postmark/SMTP. Compensation on send failure (delete EmailSendLog + revert Draft) preserves the 'log-or-no-send' invariant; this satisfies CLAUDE.md:93 because at no point does an email leave the system without a corresponding log row at-rest in Postgres at the moment of dispatch."
  - "The hard-bounce webhook is the ONLY deliverability event wired this release; the EmailSendLog status enum carries delivered/opened/clicked/bounced/complained values for forward compatibility but no code reads or writes them."
  - "Postmark MessageStream defaults to 'outbound'; metadata.projectId attaches via the Postmark Server API and is what the webhook uses to route bounces. If a future client wants per-server isolation, the adapter can be extended."
  - "SmtpTransportBuilder treats Setting.smtpCredentialsEncrypted as JSON-shaped { host, port, username, password, secure } encrypted as one blob via Task A's CryptoService — UI mask + storage scope already enforced by feature 07."
  - "The deadline processor and the (later) founder-action 'approve' path both call SendOrchestrator.sendDraft — the orchestrator is the single funnel, so all 5 business rules are enforced in one place."
  - "Existing @Public() decorator from auth/decorators is reused for the unsubscribe + webhook public routes; we do NOT add a new bypass mechanism."

coverage:
  - req: REQ-061
    tasks: [B, E]
  - req: REQ-062
    tasks: [B, D, E]
  - req: REQ-063
    tasks: [B, C, E]
  - req: REQ-064
    tasks: [E]
  - req: REQ-080
    tasks: [A, E]
  - req: REQ-100
    tasks: [C, D]
  - req: REQ-101
    tasks: [B, E]

lint_commands:
  - "pnpm turbo lint --filter=@ai-revenue-manager/api"
  - "pnpm turbo check-types --filter=@ai-revenue-manager/api"

test_commands:
  - "pnpm --filter @ai-revenue-manager/api test"

test_coverage_pct: 1.0
```
