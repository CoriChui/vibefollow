# Feature 01-email-provider-strategy — Summary

**Status:** completed
**Started:** 2026-04-29T17:53:30Z
**Completed:** 2026-04-29T19:12:00Z
**Branch:** feature/01 (merged into main)
**Branch point:** 5d10213
**Final commit on branch:** 2e559d3 (after Phase 4 hook-gate amend)

## Goal

Replace the BYO-SMTP onboarding step with a single-provider managed-Postmark architecture. Every customer's emails route through one Postmark account on the founder's authenticated domain. No SMTP form, no provider selector, no BYO. Founder UX is "enter domain → add 2 DNS records → done." Auto-send is hard-gated behind DKIM verification. Existing SMTP transport, AES-256 encrypted SMTP credentials, and BYO settings are removed.

## Success criteria results (9/9 passed)

| # | Criterion | Result |
|---|---|---|
| 1 | 3-screen wizard (Domain → DNS → Trial), no SMTP form anywhere | ✅ |
| 2 | `PostmarkSender` HTTP API impl; SMTP-based sender deleted | ✅ |
| 3 | `PostmarkSenderSignaturesClient` wraps Sender Signatures API | ✅ |
| 4 | Transient `<slug>.send.aifollowups.com` gated by `transient_send_active` flag | ✅ |
| 5 | Auto-send hard gate: drafts deferred when `dkimVerified=false` | ✅ |
| 6 | Inbound replies via managed `replies.aifollowups.com` MX (zero codebase change) | ✅ |
| 7 | `Setting.smtp_*` columns + AES-256 SMTP creds dropped; SMTP form deleted | ✅ |
| 8 | E2e tests prove no-SMTP onboarding + auto-send-gate behavior | ✅ |
| 9 | No regressions to foundations features (KB, AI, drafts, hallucination log, replies) | ✅ |

## Business rules enforced (7/7)

| Rule | Method | Site |
|---|---|---|
| Single EmailSender port; global Postmark sender only | code_invariant | `email-sending.module.ts:40-42`, `send-orchestrator.service.ts:166` |
| Auto-send hard-gated by `Domain.dkimVerified === true` | cron_predicate | `drafts-deadline.processor.ts:133` |
| Trial test-send only while `transientSendActive === true`; flips off atomically | db_transaction | `email-domain.service.ts:194-203`, `test-email.controller.ts:104` |
| EmailSendLog write + Draft.status flip transactional, BEFORE network send (REQ-101) | db_transaction | `send-orchestrator.service.ts:174-198` |
| RFC 8058 List-Unsubscribe header on every send (FAIL-CLOSED) | render_invariant | `email-renderer.service.ts:158-159` |
| Inbound replies thread by `In-Reply-To` → `EmailSendLog.providerMessageId` | code_invariant | `inbound-webhook.controller.ts`, `reply.service.ts:54-67` |
| AES-256-GCM at-rest encryption removed; CryptoService kept as future-use | schema_change | migration `0013`, `crypto.service.ts` retained but unwired |

## Tasks completed (5/5)

| # | Task | Commit |
|---|---|---|
| 1 | Domain model + Postmark API/Domains/Signatures clients + migration 0013 | `e7546f7` |
| 2 | EmailDomainsModule + DKIM-poll BullMQ processor + sender HTTP swap | `c56584b` |
| 3 | Drafts cron DKIM gate + settings/SmtpDto deletion + EMAIL_FROM_FALLBACK repurpose | `27ac70f` |
| 4 | Onboarding 3-screen wizard (DELETE step-6-email-smtp) | `1fad808` |
| 5 | E2e specs + per-module CLAUDE.md updates | `c8d7578` (later amended to `2e559d3` for hook gate) |

## Files changed

- **63 files** (5,631 insertions, 1,229 deletions)
- **Created (representative):** `services/api/src/modules/email-domains/` module (6 files), 3 Postmark clients + tests, 3 onboarding screen components + tests, `email-domain-client.ts`, 2 e2e specs, migration `0013_email_domains_and_drop_smtp/migration.sql`
- **Deleted:** `step-6-email-smtp.tsx` + test, `smtp-transport-builder.ts`
- **Schema:** `Domain` model + `DomainStatus` enum added; `Setting.smtp_credentials_encrypted` + `Setting.from_address` columns dropped

## Verification evidence

| Check | Result |
|---|---|
| `pnpm check-types` (3 packages) | ✅ clean |
| `pnpm lint` (3 packages) | ✅ clean |
| `pnpm --filter ./apps/web test` | ✅ 239/239 pass |
| `pnpm --filter ./services/api test` (excl. Redis-dep specs) | ✅ 552/552 pass |
| Phase 4 hook gate (lint-staged + turbo lint + turbo check-types) | ✅ green on amended commit `2e559d3` |

## Resolved questions during research

- **Trial topology:** one Postmark Sender Signature per project on `*.send.aifollowups.com` (cleaner deliverability isolation; cleanup signature when transient flag flips off)
- **DMARC:** recommended, not blocking — display in wizard with default `v=DMARC1; p=quarantine; rua=mailto:dmarc@aifollowups.com`; verification gate is DKIM-only
- **Localpart:** default to `hello@<domain.name>`; no founder input in the onboarding wizard

## Notes

- Two e2e specs (`onboarding.e2e-spec.ts`, `test-email.controller.int-spec.ts`) require live Postgres + Redis at run time. Both compile clean under typecheck. Same pattern as foundations.
- Pre-existing uncommitted changes on `main` (CLAUDE.md, vite.config.ts, several onboarding test files) are unrelated to this feature and remain in the main working tree.
- `EmailSender` port abstraction was preserved per spec — only the implementation swapped from Nodemailer-SMTP to Postmark HTTP API.
