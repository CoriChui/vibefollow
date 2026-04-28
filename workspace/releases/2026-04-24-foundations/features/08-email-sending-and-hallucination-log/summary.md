# Summary — feature 08-email-sending-and-hallucination-log

**Status:** completed
**Completed:** 2026-04-28T14:21:00Z
**Worktree (merged + cleaned up):** `feature/08-email-sending-and-hallucination-log`
**Tasks:** 5 / 5
**Files changed:** 37

## Goal

Delegated SMTP send: AES-256-GCM-encrypted SMTP credentials, RFC 8058 one-click unsubscribe, suppression-list pre-send gate, transactional hallucination-log write (`EmailSendLog` row in the same DB transaction as the `Draft.status` flip), Postmark hard-bounce webhook, and a per-project test-send endpoint.

## Success criteria — all met

1. **AES-256-GCM SMTP-credential encryption.** `services/api/src/common/crypto/crypto.service.ts` uses `aes-256-gcm` with `[IV(12)|authTag(16)|ciphertext]`. Tamper detection verified by 15 unit tests; plaintext never enters logger calls.
2. **List-Unsubscribe + List-Unsubscribe-Post headers + footer.** `email-renderer.service.ts` injects both RFC 8058 headers using HMAC-signed token URLs, appends a footer to both `html` and `text` bodies, and FAILS CLOSED if the URL builder errors (no header → no send).
3. **Public `POST /api/unsubscribe/:token` (idempotent).** `unsubscribe.controller.ts` is decorated with `@Public()`; `suppression.repository.ts` swallows `P2002` to make repeat POSTs no-ops.
4. **Pre-send suppression gate.** `send-orchestrator.service.ts` calls `SuppressionService.isSuppressed` BEFORE opening any DB transaction; suppressed addresses set `Draft.status='skipped'` and never create an `EmailSendLog` row.
5. **Hard-bounce → Suppression.** `webhooks.controller.ts` (`POST /api/webhooks/deliverability`) basic-auth-gated via timing-safe compare; routes `HardBounce` / `SpamComplaint` to `SuppressionService.suppress`.
6. **Transactional EmailSendLog + Draft.status flip.** `prisma.$transaction` wraps `EmailSendLog.create` + `Draft.update`; the network call to the SMTP/Postmark sender happens AFTER commit, with full compensation (delete log + revert draft) on send failure. The "log-or-no-send" invariant from `CLAUDE.md:93` holds.
7. **Provider-agnostic `EmailSender` port.** `email-sender.port.ts` + Postmark adapter (via Nodemailer SMTP) is the single registered implementation; per-project SMTP transports are built lazily by `SmtpTransportBuilder` from decrypted `Setting.smtpCredentialsEncrypted`.
8. **Test-send endpoint.** `POST /api/projects/:id/settings/test-email` (founder-owned; throws 404 on foreign founders to avoid leaking project existence). Sends via the per-project Nodemailer transport; never writes `EmailSendLog`.

## Business-rule enforcement

| Rule | Method |
| ---- | ------ |
| SMTP credentials encrypted AES-256, masked in UI, never logged | app_layer_envelope (crypto.service.ts) |
| Every outbound email logged with full decision context before send | transactional (send-orchestrator.service.ts) |
| List-Unsubscribe + List-Unsubscribe-Post + footer link required | template_constraint + send_gate (email-renderer.service.ts) |
| Unsubscribe is permanent | db_constraint + send_gate (suppression schema + send-orchestrator) |
| Hard bounces auto-add to suppression | webhook_handler (webhooks.controller.ts) |

## What changed

- **New module tree** at `services/api/src/modules/email-sending/` with sub-modules `suppression/`, `unsubscribe/`, and `hallucination-log/`.
- **New shared crypto helper** at `services/api/src/common/crypto/`.
- **New Prisma migration** `0010_email_send_log_and_suppression` with `EmailSendLog` and `Suppression` models, plus enums `EmailSendLogStatus` (forward-compatible: includes `delivered/opened/clicked/bounced/complained`, but only `sent` is written this release) and `SuppressionStatus`.
- **Deadline processor wired** to call `SendOrchestrator.sendDraft` instead of doing a bare status flip; the orchestrator is now the single funnel for ALL sends (auto-pilot deadline AND future founder-action paths).
- **New env vars** added in BOTH `packages/shared/src/schemas/env.ts` and `.env.example`:
  - `POSTMARK_WEBHOOK_USER`, `POSTMARK_WEBHOOK_PASS` (basic-auth on the deliverability webhook; required in prod).
  - `UNSUBSCRIBE_HMAC_SECRET` (≥32 chars; required in prod).
  - `UNSUBSCRIBE_PUBLIC_URL_BASE` (https-only in prod per RFC 8058).
  - `EMAIL_FROM_FALLBACK` (when `Setting.fromAddress` is null; required in prod).
- **New dependency:** `nodemailer` + `@types/nodemailer`.

## Out of scope (deferred)

- Open / click tracking pixel + link-wrap (REQ-066).
- Deliverability auto-pause at spam > 0.1% (REQ-065 actions).
- Reply handling and tone classification — feature 09.
- Onboarding 8-step wizard wiring (test-send endpoint exists; the wizard glue lives in feature 10).
- `delivered` / `opened` / `clicked` / `bounced` / `complained` writes on `EmailSendLog` — the enum values exist for forward compatibility but no webhook beyond hard-bounce wires them in.

## Verification

See `verification.md` — `passed: true` with fresh haiku-model evidence; lint + check-types clean; 446 unit/integration tests pass.
