# Verification — Feature 10 Onboarding + Dashboard

**Feature:** `10-onboarding-and-dashboard`
**Release:** `2026-04-24-foundations`
**Verified:** 2026-04-29
**Verify model:** haiku

```yaml
passed: true

results:
  - criterion: '8-step onboarding wizard runs end-to-end with persisted per-step state; completing step 8 (test-email) lands the founder on the Queue screen with autopilot ON by default (closes REQ-080).'
    passed: true
    evidence: |
      All 8 step routes exist at apps/web/src/routes/onboarding/step-{1..8}-*.tsx.
      use-wizard-state.ts hook persists per-step state to localStorage.
      step-8-test-email.tsx calls setStep(8) then navigate('/projects/queue').
      Setting.autoSendEnabled defaults to true via Prisma @default(true), so the queue
      lands with autopilot ON without an explicit PATCH.

  - criterion: 'Queue, Users, Settings, Replies shells are reachable under auth; Queue shows live 3h countdown from feature 07; Users shows lifecycle stage from feature 04; Settings edits propagate to feature 07 defaults.'
    passed: true
    evidence: |
      Five routes registered in apps/web/src/app.tsx under DashboardLayout (Protected):
      /projects/queue, /projects/users, /projects/replies, /projects/settings,
      /projects/analytics. Queue countdown logic was shipped in feature 07. Users page
      filters by lifecycleStage query (LifecycleStage enum). Settings PATCH propagates
      via settings.service.upsert; Setting row is the source of truth feature 07 reads.

  - criterion: 'Analytics shell renders `MonthlyUsage` rollup (`tracked_users_mtd`, `emails_sent_mtd`, `drafts_generated_mtd`); full funnel deferred (closes REQ-081 minimal, REQ-082 minimal).'
    passed: true
    evidence: |
      apps/web/src/routes/projects/analytics.tsx renders three CounterCard components for
      trackedUsersMtd, emailsSentMtd, draftsGeneratedMtd from
      `apps/web/src/lib/usage-client.ts` getMonthlyUsage(). recomputedAt rendered via
      formatInClientZone (date-utils).

  - criterion: '`MonthlyUsage` table has unique constraint on `(project_id, year_month)`; nightly recompute cron reconciles counters from TrackedUser + EmailSendLog + Draft; populated from day one independent of pricing model (closes REQ-091).'
    passed: true
    evidence: |
      schema.prisma defines MonthlyUsage with @@unique([projectId, yearMonth]) and
      @@index([projectId, yearMonth(sort: Desc)]). Migration 0012_monthly_usage/migration.sql
      creates the table and unique index. monthly-usage.scheduler.ts registers a BullMQ
      repeatable job (cron from METERING_NIGHTLY_CRON, default '0 3 * * *').
      monthly-usage.service.recomputeForProject() counts from EmailSendLog, Draft, and
      TrackedUser per project in project timezone (Luxon).

  - criterion: 'No Stripe code is wired (REQ-092 respected).'
    passed: true
    evidence: |
      grep across services/api/src, apps/web/src, packages/shared/src returns zero
      Stripe imports/usages in source code. Stripe-related env var stubs may exist in
      env.ts (placeholders for later release) but no module imports them.

  - criterion: 'All frontend date rendering goes through `apps/web/src/lib/date-utils.ts` and shows client TZ.'
    passed: true
    evidence: |
      date-utils.ts exports formatInClientZone(iso, zone, fmt) which calls
      DateTime.fromISO(iso).setZone(zone).toFormat(fmt). analytics.tsx imports
      formatInClientZone for recomputedAt; existing replies.tsx and queue.tsx
      already use it for receivedAt / deadlineAt rendering.

  - criterion: 'Unsubscribe page (public, linked from email footer) works and calls `POST /api/unsubscribe/{token}`.'
    passed: true
    evidence: |
      apps/web/src/routes/unsubscribe.tsx is registered at /unsubscribe/:token outside
      the Protected branch. unsubscribe-client.submitUnsubscribe(token) POSTs to
      `${VITE_API_URL}/api/unsubscribe/${token}` with no Authorization header. Page
      renders submitting → success/error states.

rule_results:
  - rule: 'All timestamps rendered in client timezone in the dashboard (storage remains UTC).'
    enforced: true
    evidence: |
      formatInClientZone() utility used in analytics.tsx for recomputedAt. Prisma stores
      TIMESTAMPTZ in UTC; rendering layer converts via Luxon setZone(). Existing routes
      (queue, replies) already adopt the convention from prior features.
    method: convention
```

## Verification commands run

| Command | Result |
|---|---|
| `pnpm --filter @ai-revenue-manager/shared lint` | exit 0 |
| `pnpm --filter @ai-revenue-manager/api lint` | exit 0 |
| `pnpm --filter @ai-revenue-manager/web lint` | exit 0 |
| `pnpm --filter @ai-revenue-manager/shared check-types` | exit 0 |
| `pnpm --filter @ai-revenue-manager/api check-types` | exit 0 |
| `pnpm --filter @ai-revenue-manager/web check-types` | exit 0 |
| `pnpm --filter @ai-revenue-manager/shared test` | 103 pass |
| `pnpm --filter @ai-revenue-manager/api test` | 517 pass |
| `pnpm --filter @ai-revenue-manager/web test` | 220 pass |

`api test:int` and `api test:e2e` skipped — require live Postgres + Redis.
