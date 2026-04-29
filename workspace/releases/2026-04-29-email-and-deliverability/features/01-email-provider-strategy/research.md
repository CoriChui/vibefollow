# Research — feature 01-email-provider-strategy

**Generated:** 2026-04-29
**Agent:** research (opus)
**Confidence summary:** HIGH for existing module shape, deletion list, and webhook reuse path. MEDIUM for Postmark Domains-vs-Sender-Signatures API choice and trial-subdomain mechanism — both narrowed to 1–2 viable paths but needs sandbox verification at implementation time. LOW only on operational details (Postmark verifyDkim rate limits, DNS propagation timing) — surface as runtime tuning, not architectural risk.

---

## Executive summary

1. **Existing module shape:** `EmailSendingModule` has a single `EmailSender` port; `PostmarkEmailSender` (Nodemailer over `smtp.postmarkapp.com:587` using `POSTMARK_SERVER_TOKEN` as both user+pass) is the global fallback, and `SmtpTransportBuilder` decrypts per-project AES-256-GCM creds from `Setting.smtpCredentialsEncrypted` to produce per-project Nodemailer transports. `SendOrchestrator.sendDraft()` picks per-project SMTP if `setting.smtpCredentialsEncrypted` is non-null, otherwise falls back to global Postmark.
2. **Cleanest deletion path:** delete `smtp-transport-builder.ts`, `test-email.controller.ts` (rewrite), `SmtpDto` in `update-settings.dto.ts`, `step-6-email-smtp.tsx` + test, `step-8-test-email.tsx` + test, `smtpCredentialsEncrypted` Bytes column on `Setting`, `smtp_*` masking helpers in `settings.service.ts`, and remove `if (setting?.smtpCredentialsEncrypted)` branch in `send-orchestrator.service.ts` (always use global Postmark via project's verified-domain `from`). `CryptoService` itself stays (still useful for any future encrypted secrets) but is no longer wired into `EmailSendingModule`/`SettingsModule`.
3. **Cleanest new-code path:** introduce `PostmarkApiClient` (uses official `postmark` npm SDK or thin `fetch` wrapper) for outbound `POST /email` (replacing Nodemailer SMTP) and the **Domains API** (`POST /domains`, `GET /domains/{id}`, `PUT /domains/{id}/verifyDkim`) for sender domain registration. Add `Domain` Prisma model (1:1 with Project) holding `postmarkDomainId`, `name`, `dkimHost/TextValue`, `returnPathCNAME`, `dkimVerified`, `transientSendActive`, `dkimVerifiedAt`. Replace step-6 with a 3-screen wizard (Domain → DNS → Trial). Add a 30s polling job (BullMQ delayed re-enqueue or React Query polling) for `verifyDkim`. Add `domainNotVerified` skip predicate to `DraftsDeadlineProcessor` so autopilot drafts are pushed forward (via `deadlineAt` bump or `escalated`) until domain verifies; trial-only test-sends use the `*.send.aifollowups.com` Postmark Sender Signature pre-verified by the operator. The existing inbound webhook (`POST /api/webhooks/inbound`) and deliverability webhook (`POST /api/webhooks/deliverability`) already use shared Basic-auth tokens — they need no per-customer change for the managed `replies.aifollowups.com` MX path; only the `from`/`MessageStream` per-project metadata routing needs to be tightened.
4. **Blocking open questions:** (a) data lifecycle for `Domain` rows when DNS never verifies (do we expire the trial or hold indefinitely?); (b) whether the transient `*.send.aifollowups.com` is implemented as one Postmark Sender Signature per project on a managed parent domain or as a single shared signature with a per-project `MailboxHash` — this affects whether Postmark Domains-API is enough or whether we additionally need Sender-Signatures API.
5. **Confidence summary:** HIGH on existing module shape, deletion list, and inbound/deliverability webhook reuse. MEDIUM on the precise Postmark API choice (Domains-API vs. Sender-Signatures-API) and trial-mode mechanism. LOW on operational details (rate-limit of `verifyDkim`, Postmark message-streams config) — these need confirmation against a Postmark sandbox account during implementation.

---

## Findings

### 1. Email-sending module — current shape

`services/api/src/modules/email-sending/` contains:

- `email-sender.port.ts:10-32` — defines `EmailMessage`, `SendResult`, `EmailSender` interface, and `EMAIL_SENDER` DI token. The interface is provider-agnostic, so swapping the implementation is clean.
- `postmark-email-sender.ts:22-88` — current Postmark adapter is **NOT** the Postmark HTTP API; it is Nodemailer over the Postmark SMTP relay (`smtp.postmarkapp.com:587`) using `POSTMARK_SERVER_TOKEN` as username AND password. Translates `metadata` → `X-PM-Metadata-*` headers.
- `smtp-transport-builder.ts:1-173` — AES-256-GCM-decrypts per-project SMTP credentials from `Setting.smtpCredentialsEncrypted`, validates via Zod, returns a cached `NodemailerEmailSender`. Cache is 100-entry FIFO keyed by `${projectId}:${updatedAt.getTime()}`. **DELETE in full.**
- `email-sending.module.ts:38-54` — registers PostmarkEmailSender + SmtpTransportBuilder + EmailRendererService + EmailSendLogRepository + SendOrchestrator + TestEmailController. Imports CryptoModule (for SMTP decryption) — drop this import after deletion.
- `send-orchestrator.service.ts:157-167` — sender selection: `if (setting?.smtpCredentialsEncrypted) sender = smtpBuilder.build(...) else sender = globalSender`. Replace this entire branch with `sender = globalSender` once smtp-transport-builder is gone. The transactional `EmailSendLog` write at lines 175-194 stays as-is.
- `email-renderer.service.ts:155-160` — sets `from = setting?.fromAddress ?? ''` (later orchestrator falls back to `EMAIL_FROM_FALLBACK`). With managed-Postmark, `from` becomes derived from the verified `Domain.name` rather than from a free-text setting. Founder may still pick a localpart (`hello@`, `team@`, etc.) — domain itself is no longer free-text.
- `test-email.controller.ts:38-133` — POST `/api/projects/:id/settings/test-email` is currently SMTP-creds-only. Must be rewritten as a **trial test-send** that uses either (a) the founder's verified domain if `dkimVerified === true`, or (b) the transient `*.send.aifollowups.com` Sender Signature if `transientSendActive === true`. **Rewrite, do not delete.**
- `suppression/`, `unsubscribe/`, `hallucination-log/` — no SMTP coupling. Untouched.

### 2. AES-256 SMTP credential storage

- Schema: `services/api/prisma/schema.prisma:319` — `smtpCredentialsEncrypted Bytes?` on `Setting`. Migration `0008_extend_setting_for_draft_queue/migration.sql:18-19` introduced the column.
- Encryption helper: `services/api/src/common/crypto/crypto.service.ts:33-61` — `aes-256-gcm` with `[IV(12) | authTag(16) | ciphertext(N)]` layout. `ENCRYPTION_KEY` env var (64-hex). **Service stays** — it is used by AES at-rest patterns elsewhere if added later, and removing it would orphan the env-var contract. But its only current consumer (`SmtpTransportBuilder`, `SettingsService`, `TestEmailController`) goes away, so the dependency removal is local.
- Reads: `settings.service.ts:60-74` (decrypts to populate masked summary), `smtp-transport-builder.ts:118` (decrypts before each cached send), `test-email.controller.ts:82` (via builder).
- Writes: `settings.service.ts:122-131` (encrypts on PATCH).
- Migration shape needed: a new migration `0013_drop_smtp_credentials/migration.sql` that runs `ALTER TABLE settings DROP COLUMN smtp_credentials_encrypted;` and `ALTER TABLE settings DROP COLUMN from_address;` (`from_address` becomes derived from `Domain` and isn't a free-text founder input anymore — but see open question on whether founder still picks a localpart). `reply_to` stays (founder still configures a reply-to).

### 3. Onboarding step 6 (SMTP form)

- File: `apps/web/src/routes/onboarding/step-6-email-smtp.tsx` (234 lines). Inputs: `fromAddress`, `replyTo`, `smtpHost`, `smtpPort`, `smtpUser`, `smtpPass`, `smtpSecure`. Submit calls `updateSettings(projectId, { fromAddress, replyTo, smtp: {...} })`, then `setStep(6)`, then navigates to `/onboarding/api-key`.
- Test: `step-6-email-smtp.test.tsx` (220 lines, 6 cases) — **delete in full**.
- Step 8 (`step-8-test-email.tsx`) calls `sendTestEmail(projectId)` which POSTs to `/api/projects/:id/settings/test-email`. Step 8 stays — but its meaning changes: it now sends through the verified domain (success → "your domain is live") or, while DNS pending, through the transient subdomain.
- Wizard shell (`_wizard-shell.tsx:4-13`) declares 8 steps as a flat array. Replacing step 6 with a 3-screen sub-flow has two reasonable shapes:
  - **Option A:** keep step 6 as a single conceptual step but have it host a 3-screen sub-router (Domain → DNS → Trial) with internal state; step counter stays at 8.
  - **Option B:** expand to 10 steps (6a Domain, 6b DNS-watch, 6c Trial). Affects the indicator UI in `_wizard-shell.tsx:4`.
  - **Recommendation (render-only):** Option A — the shell already has 8 steps and the founder cognitive cost of going from 8→10 dots in the header is real. Internal sub-state keeps the visible step count stable.
- New step-6 routes:
  - Screen 1: text input `domain` → POST `/api/projects/:id/email-domain` → server creates Postmark `Domain`, persists `Domain` row.
  - Screen 2: render `dkimHost`, `dkimTextValue`, `returnPathDomainCNAMEValue` with copy buttons. Poll GET `/api/projects/:id/email-domain` every 30s. Auto-advance on `dkimVerified === true`.
  - Screen 3: optional "fire test send via `*.send.aifollowups.com`" — calls existing test-email endpoint (which now branches on `transientSendActive`).

### 4. Existing inbound-reply pipeline

- Confirmed exists: `services/api/src/modules/reply-handling/inbound-webhook.controller.ts:35-82`. Route `POST /api/webhooks/inbound`, `@Public()` (bypasses JWT), authenticated by `verifyBasicAuth` against `POSTMARK_INBOUND_USER` / `POSTMARK_INBOUND_PASS`.
- Threading: `reply.service.ts:54-60` strips angle brackets from `In-Reply-To` and looks up by `EmailSendLog.providerMessageId`. Then `reply.service.ts:85-102` persists `Reply` row.
- **What changes for managed `replies.aifollowups.com` MX:** essentially nothing in code. The webhook is already token-based, not per-customer. The `OriginalRecipient` field on the Postmark inbound payload (already in `postmark-inbound.dto.ts:43`) carries the to-address (e.g. `acme.io+abc@replies.aifollowups.com` if using `MailboxHash`); current code does NOT route by `OriginalRecipient`, it routes by `In-Reply-To` matching an existing `EmailSendLog.providerMessageId`. That is sufficient for the managed model — replies always thread via `In-Reply-To` because the outbound `MessageID` is what Postmark inserts. **Net change: zero schema, zero controller, zero auth.** Only the Postmark dashboard config (server-token, inbound-server, MX records on `replies.aifollowups.com`) is operational, not codebase.
- One caveat: when Postmark cannot match an inbound to an `EmailSendLog` (e.g., user replies from a different mailbox after the original send-log row is GC'd in some future retention policy), `reply.service.ts:64-68` returns `skipped=true / no_project_match` — silent drop. Worth noting in concerns.

### 5. Auto-send hard gate

- Cron lives in `services/api/src/modules/drafts/drafts-deadline.processor.ts:70-103`. The `process()` method runs every minute (BullMQ).
- Current send-eligibility predicate: `Project.status === 'active'` + autopilot-on (`Setting.autoSendEnabled`) + throttle (≤20/h, line 154) + quiet-hours (line 188).
- New gate predicate needed: `Domain.dkimVerified === true` (or `transientSendActive === true` AND draft is the test-send path). Because cron-driven autopilot drafts must NOT fire through the transient subdomain (per decision `email-provider-strategy.md` line 88: "autopilot cannot fire until the domain has DKIM-verified"), the gate is strictly `dkimVerified === true` for cron.
- Implementation point: add a `domain` lookup to the `processProject` query at `drafts-deadline.processor.ts:116`. If `!domain || !domain.dkimVerified`, log `skipped_dkim_not_verified` and either (a) bump `deadline_at` by 1h to retry next tick or (b) hold drafts at `pending` and emit a metrics counter. Do NOT auto-expire — DNS often takes hours and the user is still actively doing setup.

### 6. Transient subdomain (`*.send.aifollowups.com`)

- The right place for the transient flag: a new `Domain` model 1:1 with `Project`, with a `transientSendActive: boolean` column. NOT on `Setting` because `Setting` is overloaded with frequency/quiet-hours and is conceptually project-config; domain-state is its own lifecycle.
- Postmark concept: the cleanest mapping is **one Sender Signature per project on the operator's managed `*.send.aifollowups.com` parent domain** (Sender Signatures API — see findings 8). The signature `acme.send.aifollowups.com` is created when the founder enters their domain in screen 1. Postmark allows N signatures under a verified parent — DKIM is inherited from the parent, so per-project signature creation is instant (no DNS step from the founder).
- Server-side enforcement: when sending, if `domain.dkimVerified === true` use the founder's verified domain as `From`; else if `domain.transientSendActive === true` use `acme.send.aifollowups.com` as `From`; else block. The transient flag flips OFF in the same DB transaction that flips `dkimVerified` to `true` (the polling job). After flip-off, the trial Sender Signature should ideally be deactivated/deleted via Sender Signatures DELETE endpoint (not researched in detail) to prevent reuse.

### 7. Hallucination log / EmailSendLog

- Confirmed exists: `services/api/prisma/schema.prisma:399-421` and migration `0010_email_send_log_and_suppression`. Table `email_send_logs` with `prompt JSONB`, `retrieved_chunks JSONB`, `llm_reasoning TEXT`, `confidence_score`, `provider_message_id`, `sent_at`. Transactional with draft.status flip — `send-orchestrator.service.ts:175-194`.
- **No provider-specific fields.** `provider_message_id TEXT` is generic. `to_email` and `status` are provider-agnostic. **Zero changes** to schema needed for the SMTP→HTTP-API transport swap.
- One semantic note: today `provider_message_id` holds the Nodemailer `info.messageId` (which for SMTP is the `Message-ID:` header value). After switching to Postmark HTTP API `POST /email`, `provider_message_id` will hold Postmark's `MessageID` response (UUID-like). Both are strings; reply-threading at `reply.service.ts:60` already does literal-equality match on `In-Reply-To`-stripped strings, so this is a clean migration.

### 8. Postmark Server API and Sender Signatures / Domains API (verified via WebFetch)

**Outbound send** — `POST /email` (or `POST /email/batch` for ≤500): body `{ From, To, Subject, HtmlBody, TextBody, Headers[], Metadata, MessageStream, ReplyTo, TrackOpens, TrackLinks }`; response includes `MessageID`. Authentication is `X-Postmark-Server-Token: <token>` header. We currently use SMTP relay; switching to HTTP API also unlocks per-project `MessageStream` (e.g., `outbound-acme`) which is the deliverability-isolation primitive in `email-provider-strategy.md`.

**Domain registration** — Domains API at `POST /domains`:
```
{ "Name": "example.com", "ReturnPathDomain": "pm-bounces.example.com" }
```
**Verification state** — `GET /domains/{domainid}`: returns `DKIMVerified` (bool), `DKIMUpdateStatus` ("Pending" | "Verified"), `ReturnPathDomainVerified` (bool), `WeakDKIM`, `DKIMHost`, `DKIMTextValue`, `DKIMPendingHost`, `DKIMPendingTextValue`, `ReturnPathDomainCNAMEValue` (always points to `pm.mtasv.net`). **DKIM verify trigger** — `PUT /domains/{domainid}/verifyDkim`. **DKIM rotation** — `POST /domains/{domainid}/rotatedkim`.

**Sender Signatures API** at `POST /senders` (`{ FromEmail, Name, ReplyToEmail?, ReturnPathDomain?, ConfirmationPersonalNote? }`) — used for per-from-email signature creation under a verified domain. For `*.send.aifollowups.com` trial mode, we create one signature per project (the operator's parent domain is pre-verified once).

**DNS records founder must add** (per Domains API response):
1. **DKIM TXT record:** `DKIMHost` (subdomain) + `DKIMTextValue` (RSA public key).
2. **Return-Path CNAME:** founder-chosen subdomain (e.g. `pm-bounces.acme.io`) → `pm.mtasv.net`.

That is **2 DNS records** — exactly matching `email-provider-strategy.md` line 28 ("DKIM CNAME + DMARC TXT"). Note however that the strategy doc says "DKIM CNAME" but Postmark returns DKIM as a **TXT record**, not a CNAME. The CNAME is the Return-Path. Worth surfacing as a documentation drift, NOT a strategy gap. DMARC is NOT returned by Postmark — it is set up by the founder (or operator) independently. Recommend treating DMARC as optional / phase-2 and not blocking onboarding on it.

**Polling cadence:** Postmark docs do not specify an explicit cadence. The `DKIMUpdateStatus` field transitions Pending→Verified once DNS propagates. The decision doc proposes 30s polling; that is reasonable and unlikely to hit Postmark rate limits at our scale (one project per founder, polling runs only during the 5–60 minute setup window). MEDIUM confidence — verify against Postmark's per-account rate limits during implementation.

**Node SDK:** The official `postmark` npm package (v4.0.7, supports Node ≥14) covers both endpoints. NestJS 11 + Prisma 6 are entirely API-version-agnostic for this; no compatibility issues.

### 9. Stack constraints

- `services/api/package.json` does NOT currently depend on `postmark` SDK (verified via grep). Adding `postmark@^4.0.7` is a clean addition.
- `services/api/src/common/redis/...` and BullMQ are already wired — DKIM polling job can be a BullMQ delayed retry pattern (re-enqueue self with 30s delay) rather than client-side polling, which is more reliable for "DNS verified after founder closes browser tab" cases.
- Recommend using both: server-side BullMQ polling for the canonical DB state, client-side React Query polling for the wizard UX (auto-advance on screen 2 → 3).

### 10. Test infrastructure

- Backend: Jest + ts-jest with TZ=UTC. Existing patterns: `test-email.controller.int-spec.ts` builds an in-memory Map-based PrismaService mock, `ioredis-mock` for BullMQ, `supertest` for HTTP. Tests for new `PostmarkApiClient` + `Domain` controller follow the same shape — see `webhooks.controller.int-spec.ts` for a similar Postmark-payload test pattern.
- Frontend: Vitest + Testing Library + jsdom, TZ=UTC. Mock the settings client; mock `useWizardState`. New tests for the 3-screen wizard mirror `step-6-email-smtp.test.tsx` patterns but mock the new `email-domain-client` instead.

### Cross-cutting concerns

- `EMAIL_FROM_FALLBACK` env var (`packages/shared/src/schemas/env.ts:50`) is currently used as a fallback when `Setting.fromAddress` is null. With managed-Postmark, `Setting.fromAddress` likely becomes derived (e.g. `hello@<domain.name>`) — so `EMAIL_FROM_FALLBACK` either becomes a fallback for trial-mode (`hello@<slug>.send.aifollowups.com`) or is removed in favor of derivation. Open question on cleanup.
- The decision doc (`email-provider-strategy.md` line 50) says "delete the existing `services/api/src/modules/email-sending/` SMTP transport code" — but the `PostmarkEmailSender` (Nodemailer SMTP relay) is also "SMTP". The right reading is: replace `PostmarkEmailSender`'s SMTP transport with HTTP-API transport, and delete `SmtpTransportBuilder` entirely. The `EmailSender` port/interface stays (it abstracts at the right level).
- The `test-email.controller.ts:67-78` currently throws 400 if `smtp_not_configured`. The new condition becomes `domain_not_registered` (no Domain row) — and the test-send path branches on `domain.dkimVerified` vs `domain.transientSendActive`.

---

## Resolved questions

(populated by orchestrator after user resolution of blocking questions; see also `research-output.yaml`)
