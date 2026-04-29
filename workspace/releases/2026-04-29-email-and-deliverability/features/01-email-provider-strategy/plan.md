# Plan — feature 01-email-provider-strategy

**Generated:** 2026-04-29
**Agent:** plan (opus)
**Test coverage:** 1.0 (5/5 tasks have test_spec; none are pure scaffolding)
**DAG shape:** linear with one parallel slot — `1 → 2 → {3, 4} → 5`

## Overview

Single-provider Postmark email setup with domain-authentication wizard. Replaces the BYO-SMTP onboarding step with a managed-Postmark architecture: every customer's emails route through one Postmark account, on the founder's authenticated domain. Auto-send is hard-gated behind DKIM verification. Existing SMTP transport, AES-256 encrypted SMTP credentials, BYO settings, and the SMTP form UI are removed. Inbound replies route through a managed `replies.aifollowups.com` MX subdomain (zero codebase change, operator config only). A transient `<slug>.send.aifollowups.com` test-send mode is available only during DNS propagation, and self-revokes once the founder's domain DKIM-verifies.

## Resolved questions (user-confirmed during research)

- **Trial topology:** one Postmark Sender Signature per project on `*.send.aifollowups.com` (cleaner deliverability isolation).
- **DMARC:** recommended, not blocking — display TXT in wizard with default `v=DMARC1; p=quarantine; rua=mailto:dmarc@aifollowups.com`; verification gate is DKIM-only.
- **Localpart:** default to `hello@<domain.name>`; no founder input in the onboarding wizard.

## Plan output (machine-parseable)

```yaml
tasks:
  - id: domain-model-and-postmark-clients
    title: "Prisma migration + Domain entity + Postmark API/Domains/Signatures clients"
    description: |
      Foundation layer. Author single atomic Prisma migration `0013_email_domains_and_drop_smtp` that:
      (a) CREATEs `domains` table 1:1 with `projects` (postmark_domain_id, name, dkim_host, dkim_text_value,
      return_path_cname_value, dkim_verified bool, dkim_verified_at timestamptz?, transient_send_active bool,
      postmark_signature_id text?, status enum: pending_dns|trial_active|verified|verification_failed,
      created_at, updated_at);
      (b) DROPs `settings.smtp_credentials_encrypted` and `settings.from_address`.
      Add `Domain` model + relation on `Project` in `schema.prisma`.
      Add `postmark@^4.0.7` to `services/api/package.json`. Build three thin clients in
      `services/api/src/modules/email-domains/clients/`:
      - `postmark-api.client.ts` — outbound POST /email (X-Postmark-Server-Token), returns MessageID.
      - `postmark-domains.client.ts` — POST /domains, GET /domains/{id}, PUT /domains/{id}/verifyDkim.
      - `postmark-signatures.client.ts` — POST /senders, DELETE /senders/{id}.
      Add `POSTMARK_ACCOUNT_TOKEN`, `POSTMARK_TRIAL_PARENT_DOMAIN` to env Zod schema +
      `.env.example` + `scripts/generate-env-example.ts`.
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/0013_email_domains_and_drop_smtp/migration.sql
      - services/api/package.json
      - services/api/src/modules/email-domains/clients/postmark-api.client.ts
      - services/api/src/modules/email-domains/clients/postmark-domains.client.ts
      - services/api/src/modules/email-domains/clients/postmark-signatures.client.ts
      - services/api/src/modules/email-domains/clients/postmark-api.client.spec.ts
      - services/api/src/modules/email-domains/clients/postmark-domains.client.spec.ts
      - services/api/src/modules/email-domains/clients/postmark-signatures.client.spec.ts
      - packages/shared/src/schemas/env.ts
      - .env.example
      - scripts/generate-env-example.ts
    depends_on: []
    verification: |
      - `pnpm --filter ./services/api prisma migrate dev` applies cleanly on a fresh DB.
      - `pnpm --filter ./services/api prisma migrate deploy` round-trips with no `from_address` or `smtp_credentials_encrypted` references in `schema.prisma`.
      - Three Postmark clients export their interfaces; `pnpm check-types` passes.
      - Zod env schema accepts the two new vars; `.env.example` mirrors it (verified by `pnpm generate:env --check`).
    test_spec: |
      - postmark-api.client.spec.ts: covers POST /email request shape (X-Postmark-Server-Token, MessageStream, Headers[List-Unsubscribe]), maps response.MessageID → SendResult.providerMessageId, surfaces 422 InactiveRecipient as a typed error.
      - postmark-domains.client.spec.ts: covers POST /domains (Name, ReturnPathDomain), GET /domains/{id} parses DKIMVerified/DKIMHost/DKIMTextValue/ReturnPathDomainCNAMEValue, PUT verifyDkim returns DKIMUpdateStatus.
      - postmark-signatures.client.spec.ts: covers POST /senders (FromEmail under *.send.aifollowups.com parent) and DELETE /senders/{id}.
      - Migration round-trip test (Jest int-spec) asserts the `domains` table FK to `projects` and the dropped Setting columns are gone.
    intake_ref: "REQ-061"
    constraints:
      - "Single atomic Prisma migration — DROP smtp_credentials_encrypted + from_address AND CREATE domains in one .sql file."
      - "Use official `postmark` SDK; do NOT hand-roll fetch wrappers."
    integration: "postmark.domains-api postmark.email-api postmark.sender-signatures-api"

  - id: email-domains-module-and-sender-swap
    title: "EmailDomainsModule (controller + service + DKIM-poll job) and PostmarkEmailSender HTTP swap"
    description: |
      Build new `EmailDomainsModule` at `services/api/src/modules/email-domains/`:
      - `email-domain.controller.ts`: `POST /api/projects/:id/email-domain` (founder enters domain.name; service
        creates Postmark Domain + creates per-project transient Sender Signature on
        `<slug>.send.aifollowups.com`, persists Domain row with transientSendActive=true), `GET /api/projects/:id/email-domain`
        (returns dkimHost/dkimTextValue/returnPathCnameValue/dkimVerified/transientSendActive/status), and a recommended-but-not-blocking DMARC TXT in the response payload (default `v=DMARC1; p=quarantine; rua=mailto:dmarc@aifollowups.com`).
      - `email-domain.service.ts`: orchestrates client calls, owns the transactional flip (dkimVerified=true ⇒ transientSendActive=false ⇒ DELETE /senders/{id} in same DB tx).
      - `dkim-poll.processor.ts` (BullMQ): re-enqueues self every 30s, capped ~6h (720 attempts), calls `verifyDkim` then `GET /domains/{id}`. On verified: flip flags + delete signature.
      Rewrite `services/api/src/modules/email-sending/postmark-email-sender.ts` to use HTTP API client (no Nodemailer).
      DELETE `smtp-transport-builder.ts`, drop `if (setting?.smtpCredentialsEncrypted)` branch in
      `send-orchestrator.service.ts` (always use global EmailSender). Update `email-sending.module.ts` to drop CryptoModule import + SmtpTransportBuilder provider; inject `EmailDomainsModule` so the orchestrator can read Domain.
      Rewrite `test-email.controller.ts` to branch on dkimVerified vs transientSendActive (no SMTP-creds path).
      Default localpart is `hello@<domain.name>` derived in `email-renderer.service.ts:155-160`.
    files:
      - services/api/src/modules/email-domains/email-domain.controller.ts
      - services/api/src/modules/email-domains/email-domain.service.ts
      - services/api/src/modules/email-domains/email-domains.module.ts
      - services/api/src/modules/email-domains/dkim-poll.processor.ts
      - services/api/src/modules/email-domains/dto/create-email-domain.dto.ts
      - services/api/src/modules/email-domains/email-domain.service.spec.ts
      - services/api/src/modules/email-domains/dkim-poll.processor.spec.ts
      - services/api/src/modules/email-domains/email-domain.controller.int-spec.ts
      - services/api/src/modules/email-sending/postmark-email-sender.ts
      - services/api/src/modules/email-sending/email-sending.module.ts
      - services/api/src/modules/email-sending/send-orchestrator.service.ts
      - services/api/src/modules/email-sending/test-email.controller.ts
      - services/api/src/modules/email-sending/email-renderer.service.ts
      - services/api/src/modules/email-sending/smtp-transport-builder.ts          # DELETE
      - services/api/src/app.module.ts
    depends_on: [domain-model-and-postmark-clients]
    verification: |
      - `POST /api/projects/:id/email-domain` returns DNS records and creates both a Postmark Domain and a project Sender Signature.
      - `GET` returns `dkimVerified` flipping false→true after the poll job sees Postmark Verified.
      - The transactional flip (dkimVerified=true + transientSendActive=false + DELETE /senders/{id}) commits as one DB tx.
      - `services/api/src/modules/email-sending/smtp-transport-builder.ts` no longer exists; CryptoModule is no longer imported by `email-sending.module.ts`.
      - `pnpm --filter ./services/api test` passes.
    test_spec: |
      - email-domain.service.spec.ts: registers Domain via Postmark client, persists row with transientSendActive=true, default localpart `hello@<domain.name>`; transactional flip on verify (flag flip + signature DELETE) commits atomically; rolls back if signature delete fails.
      - dkim-poll.processor.spec.ts: re-enqueues with 30s delay while pending, exits cleanly on verified, gives up after 720 attempts and sets status=verification_failed.
      - email-domain.controller.int-spec.ts (supertest + in-memory Prisma + mocked Postmark clients): POST creates row and returns DNS records incl. recommended DMARC TXT; GET reflects status.
      - test-email.controller.int-spec.ts (rewrite existing): trial path uses `<slug>.send.aifollowups.com` From, verified path uses founder domain From, errors with `domain_not_registered` when no Domain row.
      - send-orchestrator.spec.ts (update): always uses global EmailSender; no SMTP branch; List-Unsubscribe header set on every send (FAIL-CLOSED).
      - postmark-email-sender HTTP spec: invokes PostmarkApiClient.email(), maps MessageID → providerMessageId stored on EmailSendLog.
    intake_ref: "REQ-061"
    constraints:
      - "EmailSender port stays — only the implementation swaps from Nodemailer-SMTP to HTTP-API."
      - "Inbound webhook controller MUST stay untouched (provider-agnostic, token-authed)."
      - "Sender Signature DELETE happens in same DB tx as the dkimVerified flip."
    integration: "postmark.email-api postmark.domains-api postmark.sender-signatures-api bullmq"

  - id: autopilot-gate-and-settings-cleanup
    title: "Drafts cron DKIM gate + Settings/SmtpDto deletion + EMAIL_FROM_FALLBACK repurpose"
    description: |
      Drafts gate: in `drafts-deadline.processor.ts:116`, join `Domain` on Project. If `!domain || !domain.dkimVerified`,
      do NOT expire/escalate — bump `deadline_at += 1h` and keep `status='pending'`, log `skipped_dkim_not_verified`.
      Cron MUST never fire through the transient subdomain.
      Settings cleanup: delete `SmtpDto` from `update-settings.dto.ts`; remove every `smtp*`/`from_address` masking
      and read/write helper from `settings.service.ts` and the matching controller endpoints/responses;
      ensure the masked-summary GET no longer references SMTP. Drop the `update_settings_smtp_only`
      assertion in any settings spec.
      Repurpose `EMAIL_FROM_FALLBACK` semantics: it is now the operator-noreply address used for
      trial-mode + system emails (e.g. `noreply@aifollowups.com`); update the Zod schema description
      and the `.env.example` comment, and update `email-renderer.service.ts` consumption to derive
      `from = hello@<domain.name>` for verified, `<slug>.send.aifollowups.com` for trial, and
      EMAIL_FROM_FALLBACK only for project-less system emails.
    files:
      - services/api/src/modules/drafts/drafts-deadline.processor.ts
      - services/api/src/modules/drafts/drafts-deadline.processor.spec.ts
      - services/api/src/modules/settings/dto/update-settings.dto.ts
      - services/api/src/modules/settings/settings.service.ts
      - services/api/src/modules/settings/settings.service.spec.ts
      - services/api/src/modules/settings/settings.controller.ts
      - services/api/src/modules/settings/settings.e2e-spec.ts
      - packages/shared/src/schemas/env.ts
      - .env.example
      - services/api/src/modules/email-sending/email-renderer.service.ts
      - services/api/src/modules/email-sending/email-renderer.service.spec.ts
    depends_on: [domain-model-and-postmark-clients]
    verification: |
      - Drafts cron unit test: with `domain.dkimVerified=false`, draft stays `pending` and `deadline_at` increases by 1h; with `dkimVerified=true`, sends as before.
      - `update-settings.dto.ts` no longer exports `SmtpDto`; PATCH /api/projects/:id/settings rejects any `smtp` payload as ValidationError.
      - `pnpm --filter ./services/api test` and `pnpm check-types` pass.
      - `EMAIL_FROM_FALLBACK` semantics described in env Zod schema match operator-noreply usage.
    test_spec: |
      - drafts-deadline.processor.spec.ts: new case `defers_drafts_when_domain_unverified` — pending draft past deadline + domain unverified ⇒ status stays pending, deadline_at += 1h, no EmailSender call. Existing throttle/quiet-hours cases still pass.
      - settings.service.spec.ts: removes SMTP-related cases; adds `rejects_smtp_payload` and `no_smtp_in_masked_summary`.
      - settings.e2e-spec.ts: updates request fixtures to drop SMTP fields, asserts 400 when smtp_* present.
      - email-renderer.service.spec.ts: `from` derives from Domain (verified vs trial vs fallback) — three cases.
    intake_ref: "REQ-052,REQ-053,REQ-055,REQ-051"
    constraints:
      - "Auto-send hard gate: drafts MUST be deferred (deadline_at += 1h, status stays 'pending') when domain unverified — do NOT expire/escalate."
      - "Cron MUST never fire through the transient subdomain."
    integration: "drafts-deadline-cron"

  - id: onboarding-step-6-domain-wizard
    title: "3-screen domain-auth wizard (Domain → DNS → Trial) replacing step-6 SMTP form"
    description: |
      DELETE `apps/web/src/routes/onboarding/step-6-email-smtp.tsx` and `step-6-email-smtp.test.tsx` in full.
      Build new step-6 component that hosts an internal sub-router (no expansion of the visible 8-step counter
      in `_wizard-shell.tsx`):
      - Screen 1 (Domain): single text input `domain` → `POST /api/projects/:id/email-domain` via new
        `apps/web/src/lib/email-domain-client.ts` (typed against shared schemas).
      - Screen 2 (DNS): renders `DKIMHost`, `DKIMTextValue`, `ReturnPathCNAMEValue` with copy buttons; renders
        recommended DMARC TXT (with copy button) clearly labeled `recommended, not required`. React Query 30s
        polling on `GET /api/projects/:id/email-domain`. Auto-advances on `dkimVerified === true`.
      - Screen 3 (Trial): copy "We'll route a test send through `<slug>.send.aifollowups.com` until your domain
        verifies." Optional "Send test email" button calling existing `/api/projects/:id/settings/test-email`.
      Update `step-8-test-email.tsx` semantics: success message changes from "SMTP works" to "your domain is live"
      when `dkimVerified=true`, else falls back to trial-mode messaging. Update labels in `_wizard-shell.test.tsx`
      (step-6 label changes from "Email SMTP" → "Email domain"). No change to step indicator count.
    files:
      - apps/web/src/routes/onboarding/step-6-email-smtp.tsx                  # DELETE
      - apps/web/src/routes/onboarding/step-6-email-smtp.test.tsx             # DELETE
      - apps/web/src/routes/onboarding/step-6-email-domain.tsx
      - apps/web/src/routes/onboarding/step-6-email-domain.test.tsx
      - apps/web/src/routes/onboarding/step-6/screen-domain.tsx
      - apps/web/src/routes/onboarding/step-6/screen-dns.tsx
      - apps/web/src/routes/onboarding/step-6/screen-trial.tsx
      - apps/web/src/routes/onboarding/step-6/screen-dns.test.tsx
      - apps/web/src/routes/onboarding/_wizard-shell.tsx
      - apps/web/src/routes/onboarding/_wizard-shell.test.tsx
      - apps/web/src/routes/onboarding/step-8-test-email.tsx
      - apps/web/src/routes/onboarding/step-8-test-email.test.tsx
      - apps/web/src/lib/email-domain-client.ts
      - apps/web/src/lib/email-domain-client.test.ts
    depends_on: [email-domains-module-and-sender-swap]
    verification: |
      - `step-6-email-smtp.tsx` and its test no longer exist in the tree.
      - `_wizard-shell.tsx` still declares 8 steps; visible step counter stable.
      - Vitest run for new step-6 components: input → POST → DNS render → 30s poll → auto-advance → optional test send.
      - `pnpm --filter ./apps/web test` passes.
    test_spec: |
      - step-6-email-domain.test.tsx: full sub-router happy path, error states (invalid domain, server error), screen-3 trial test-send.
      - screen-dns.test.tsx: copy buttons populate clipboard with DKIM TXT + Return-Path CNAME + DMARC TXT (labelled recommended); 30s React Query interval is configured; auto-advance fires on dkimVerified=true.
      - email-domain-client.test.ts: typed POST and GET against MSW mock.
      - _wizard-shell.test.tsx: updated step-6 label "Email domain"; step counter still 8.
      - step-8-test-email.test.tsx: success message branches by dkimVerified.
    intake_ref: "REQ-061"
    constraints:
      - "Visible step counter stays at 8 — internal sub-router, NOT 10 steps."
      - "No SMTP fields anywhere in founder UI."
      - "DMARC is recommended, not blocking — wizard renders it but does not gate verification on it."

  - id: e2e-and-docs-cleanup
    title: "End-to-end onboarding + auto-send-gate e2e + per-module CLAUDE.md updates"
    description: |
      Author two end-to-end specs:
      1. `services/api/src/modules/email-domains/onboarding.e2e-spec.ts` — founder completes onboarding
         WITHOUT typing SMTP creds: POST /api/projects → step-6 POST /email-domain → poll until
         (mocked) Postmark returns DKIMVerified → GET reflects status=verified, transient_send_active=false.
      2. `services/api/src/modules/drafts/autopilot-gate.e2e-spec.ts` — draft created and matured past
         deadline while domain unverified ⇒ stays pending, deadline_at bumped; once Domain is flipped
         verified, the next cron tick sends and writes EmailSendLog with provider_message_id from
         PostmarkApiClient mock — proves the FAIL-CLOSED gate.
      Doc updates (no new docs — only edit existing CLAUDE.md files):
      - `services/api/src/modules/email-sending/CLAUDE.md` — note transport is HTTP API, SmtpTransportBuilder removed.
      - `services/api/src/modules/settings/CLAUDE.md` — note SmtpDto + smtp_credentials_encrypted removed; from_address derived from Domain.
      - `services/api/src/modules/drafts/CLAUDE.md` — document the dkimVerified gate predicate.
      - `apps/web/src/routes/onboarding/CLAUDE.md` (or the closest existing CLAUDE.md) — document the 3-screen sub-router.
      - Top-level `CLAUDE.md` Draft Lifecycle Logic section — append the dkimVerified hard gate bullet.
    files:
      - services/api/src/modules/email-domains/onboarding.e2e-spec.ts
      - services/api/src/modules/drafts/autopilot-gate.e2e-spec.ts
      - services/api/src/modules/email-sending/CLAUDE.md
      - services/api/src/modules/settings/CLAUDE.md
      - services/api/src/modules/drafts/CLAUDE.md
      - apps/web/src/routes/onboarding/CLAUDE.md
      - CLAUDE.md
    depends_on: [email-domains-module-and-sender-swap, autopilot-gate-and-settings-cleanup, onboarding-step-6-domain-wizard]
    verification: |
      - Both e2e specs run green under `pnpm --filter ./services/api test`.
      - All four module-level CLAUDE.md files no longer mention "SMTP form", "SmtpDto", or "smtp_credentials_encrypted" in current-state context.
      - Top-level `CLAUDE.md` Draft Lifecycle Logic section lists the dkimVerified hard gate.
    test_spec: |
      - onboarding.e2e-spec.ts: end-to-end happy path with mocked Postmark; asserts no SMTP fields ever submitted.
      - autopilot-gate.e2e-spec.ts: deferral while unverified, send-on-verify with EmailSendLog row written transactionally before network send (REQ-101).
    intake_ref: "REQ-101,REQ-061,REQ-051"
    constraints:
      - "EmailSendLog write + Draft.status flip are transactional and committed BEFORE network send (REQ-101)."

execution_order:
  - domain-model-and-postmark-clients
  - email-domains-module-and-sender-swap
  - autopilot-gate-and-settings-cleanup
  - onboarding-step-6-domain-wizard
  - e2e-and-docs-cleanup

risks:
  - "Postmark `verifyDkim` rate-limit is undocumented at our polling cadence (30s × 720 attempts/project). Mitigation: jitter the BullMQ delay ±5s and exponential-backoff after 3 consecutive 4xx responses; also stop polling when Postmark already returns Verified=true."
  - "Postmark Sender Signature creation under `*.send.aifollowups.com` parent assumes the parent domain is pre-verified once at operator level. If the parent isn't yet verified in the operator's Postmark account, screen-3 trial mode silently 422s. Add a startup-check in `EmailDomainsModule.onModuleInit` that GETs the parent domain and logs a fatal error if unverified."
  - "Transactional flip (dkimVerified=true + transient_send_active=false + DELETE /senders/{id}) crosses a network boundary inside a DB tx. If Postmark DELETE fails after the DB commit, we leak a Sender Signature. Mitigation: persist `signature_pending_delete=true`, run a daily cleanup job."
  - "`provider_message_id` semantics shift from Nodemailer SMTP `Message-ID` to Postmark `MessageID` UUID. Existing reply-threading via In-Reply-To still works (literal-equality match) but any historical EmailSendLog rows from before the switch will not thread to inbound replies for stale threads. Acceptable since the product is pre-launch."
  - "Drafts deferred via `deadline_at += 1h` while domain unverified can drift many hours into quiet-hours. Confirm during review that the existing quiet-hours combiner correctly re-defers them to the next open window."
  - "DELETE-heavy migration: `from_address` removal will break any seed data or test fixture still PATCHing it. Search-and-update is part of task 3 (settings.e2e-spec, settings.service.spec)."

assumptions:
  - "Trial mode uses one Sender Signature per project on `*.send.aifollowups.com` (POST /senders), not a single shared signature with MailboxHash routing. (resolved_questions: 'Trial mode topology' — cleaner deliverability isolation; cleanup signature when transient flag flips off.)"
  - "DMARC TXT is rendered in the wizard as recommended-not-blocking with default `v=DMARC1; p=quarantine; rua=mailto:dmarc@aifollowups.com` and a copy button; verification gate is DKIM-only. (resolved_questions: 'DMARC handling in wizard'.)"
  - "Default localpart `hello@<domain.name>` is derived server-side; no localpart input in the onboarding wizard; customization is post-onboarding Settings (out of scope here). (resolved_questions: 'Localpart picker'.)"
  - "Domain rows live in NEW `services/api/src/modules/email-domains/` module. Stale Domain rows persist indefinitely (admin-dashboard concern, not auto-GC). Domain rotation is out of scope. EMAIL_FROM_FALLBACK is repurposed to operator-noreply for trial mode + system emails. (resolved_questions: 'Trial-mode auto-defaults'.)"
  - "Visible step counter stays at 8; step-6 hosts a 3-screen internal sub-router. (constraints + intent_qa: scope boundary excludes 'Advanced settings' panel.)"
  - "EmailSender port (`email-sender.port.ts`) stays at the same abstraction; only the concrete implementation swaps from Nodemailer-SMTP to Postmark HTTP API. (constraints + intent_qa 'What does this feature explicitly NOT do?' — no provider selector.)"
  - "Inbound webhook controller is left untouched; replies thread by In-Reply-To → EmailSendLog.providerMessageId. The Postmark dashboard config (managed `replies.aifollowups.com` MX) is operator setup, not codebase. (research findings 4.)"
  - "CryptoService is kept in the codebase as an unused future-use utility, even though no consumer remains after task 2/3."

coverage:
  - requirement_id: "REQ-051"
    text: "Autopilot ON by default; flipping OFF discards expired drafts; never a manual-approval queue."
    covered_by: [autopilot-gate-and-settings-cleanup, e2e-and-docs-cleanup]
  - requirement_id: "REQ-052"
    text: "Deadline configurable {1,2,3,4,8,24}h; deadline-check cron flips pending → auto_sent at expiry."
    covered_by: [autopilot-gate-and-settings-cleanup]
  - requirement_id: "REQ-053"
    text: "Quiet hours 22:00–08:00 in client timezone."
    covered_by: [autopilot-gate-and-settings-cleanup]
  - requirement_id: "REQ-055"
    text: "20 drafts/hour/project throttle, prioritized by engagement score."
    covered_by: [autopilot-gate-and-settings-cleanup]
  - requirement_id: "REQ-061"
    text: "RFC 8058 one-click unsubscribe; no SMTP creds stored; managed-domain Postmark architecture."
    covered_by: [domain-model-and-postmark-clients, email-domains-module-and-sender-swap, onboarding-step-6-domain-wizard, e2e-and-docs-cleanup]
  - requirement_id: "REQ-062"
    text: "AES-256 at-rest for SMTP creds, masked in UI, never logged. (Removed: no SMTP creds to protect.)"
    covered_by: [domain-model-and-postmark-clients, autopilot-gate-and-settings-cleanup]
  - requirement_id: "REQ-072"
    text: "AI does NOT reply on behalf of client in MVP; tone-classify + auto-pause."
    covered_by: []
  - requirement_id: "REQ-100"
    text: "Compliance non-negotiable on every send."
    covered_by: [email-domains-module-and-sender-swap]
  - requirement_id: "REQ-101"
    text: "EmailSendLog write + Draft.status flip transactional and committed BEFORE network send."
    covered_by: [email-domains-module-and-sender-swap, e2e-and-docs-cleanup]

lint_commands:
  - "pnpm lint"
  - "pnpm check-types"

test_commands:
  - "pnpm --filter ./services/api test"
  - "pnpm --filter ./apps/web test"

test_coverage_pct: 1.0
```
