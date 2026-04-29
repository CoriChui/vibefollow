# Summary — Feature 10 Onboarding + Dashboard

**Feature:** `10-onboarding-and-dashboard`
**Release:** `2026-04-24-foundations`
**Status:** `completed`
**Started:** 2026-04-28T16:45:00Z
**Completed:** 2026-04-29T00:55:00Z

## Goal

Deliver the founder-facing UX that stitches every backend feature together: 8-step onboarding wizard, dashboard shells (Queue + Users + Settings + Replies + Analytics), the `MonthlyUsage` entity with nightly recompute cron, and the public unsubscribe page. Stripe and the full deliverability dashboard are explicitly deferred.

## Success criteria results

| # | Criterion | Result |
|---|---|---|
| 1 | 8-step wizard runs end-to-end with persisted state; step 8 lands on Queue with autopilot ON | passed |
| 2 | Queue / Users / Settings / Replies shells reachable under auth; Settings edits propagate to feature 07 | passed |
| 3 | Analytics shell renders MonthlyUsage rollup (3 MTD counters) | passed |
| 4 | `MonthlyUsage` table with `@@unique(projectId, yearMonth)`; nightly cron reconciles from TrackedUser + EmailSendLog + Draft | passed |
| 5 | No Stripe code wired | passed |
| 6 | All frontend date rendering goes through `date-utils.ts` (client TZ) | passed |
| 7 | Public `/unsubscribe/:token` page works and POSTs to backend endpoint | passed |

## Tasks completed

| ID | Task | Commit |
|---|---|---|
| A | `MonthlyUsage` model + migration `0012` + `metering` module + nightly BullMQ cron + GET endpoint | `6942135` |
| B | `GET/PATCH /api/projects/:id/settings` (encrypted SMTP) + `GET /api/projects/:id/tracked-users` (filter, search, pagination) | `973a0f4` |
| C | Public `/unsubscribe/:token` frontend page | `5bdf45e` |
| D | Shared `DashboardLayout` sidebar + Users / Settings / Analytics shells + 3 fetch clients | `a0c24ef` |
| E | 8-step onboarding wizard (`/onboarding/*`) with `localStorage` per-step state | `796b326` (after hook gate amend) |

## Files changed

75 files (api + web + shared + migration). ~9,000 net lines added.

## Out of scope (deliberately deferred)

- Stripe wiring (REQ-092 respected).
- Open/click tracking pixels + link wrap.
- Deliverability dashboard / DeliverabilityMetric entity.
- Full analytics funnel (only the minimal MonthlyUsage rollup ships).
- A standalone unsubscribe-candidate review page (founders see negative replies in the Replies feed; dedicated review queue deferred).

## Notes

- Postmark Inbound + tone analysis (feature 09) and the Replies UI (feature 10's sidebar) close the founder feedback loop end-to-end.
- The `MonthlyUsage` cron is BullMQ-backed (mirrors `trigger-rules.scheduler.ts`); no `@nestjs/schedule`. `METERING_NIGHTLY_CRON` defaults to `'0 3 * * *'` UTC.
- SMTP credentials are encrypted at rest via the existing `CryptoService`. The PATCH endpoint never returns the password — only `smtpConfigured: boolean` plus masked host/user.
- The wizard reuses every existing backend endpoint; no new onboarding-specific backend module was needed.
- `apps/web/src/lib/date-utils.ts` already existed; success_criteria #6 was a verification check, not a build task.

## Tests

- Shared: 103 pass.
- API: 517 unit tests pass (incl. metering service + processor + e2e, settings service + e2e, tracked-users service + e2e).
- Web: 220 pass (incl. dashboard-layout, users / settings / analytics routes, unsubscribe, all 8 wizard steps, wizard shell, use-wizard-state, onboarding-client).
- `api test:int` and `api test:e2e` skipped locally (require live Postgres + Redis).
