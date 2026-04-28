# Plan — Feature 10 Onboarding + Dashboard

**Feature:** `10-onboarding-and-dashboard`
**Release:** `2026-04-24-foundations`
**Generated:** 2026-04-28
**Plan agent:** opus

## Goal

Deliver the founder-facing UX that stitches every backend feature together: 8-step onboarding wizard with persisted state, dashboard shells for Queue/Users/Settings/Replies/Analytics, the `MonthlyUsage` entity + nightly recompute cron, and the public unsubscribe page. Stripe and the full deliverability dashboard are explicitly out of scope.

## DAG

```
monthly-usage-and-cron ─────────────┐
                                    ├──> dashboard-shells-and-shared-layout ───> onboarding-wizard
settings-and-users-endpoints ───────┘                                                 ▲
                                                                                      │
unsubscribe-public-page (independent — can run any time)                              │
                                                                                      │
                              (onboarding-wizard also depends on settings endpoints) ─┘
```

## Plan

```yaml
tasks:
  - id: monthly-usage-and-cron
    title: 'Add MonthlyUsage model, nightly recompute cron, and analytics-rollup endpoint'
    description: |
      Backend-only task. Owns the `MonthlyUsage` domain entity end-to-end so the
      Analytics shell has data from day one and Stripe can later consume it without
      schema work.

      1. Prisma schema — add `MonthlyUsage` model with fields:
         `id` (UUID), `projectId` (FK → Project, cascade), `yearMonth` (String,
         format `YYYY-MM`), `trackedUsersMtd` (Int default 0),
         `emailsSentMtd` (Int default 0), `draftsGeneratedMtd` (Int default 0),
         `recomputedAt` (TIMESTAMPTZ), `createdAt` / `updatedAt` (TIMESTAMPTZ).
         Unique constraint `@@unique([projectId, yearMonth])`. Indexed
         `[projectId, yearMonth(desc)]`. Snake_case via `@@map("monthly_usage")`.
      2. Migration — generate `prisma/migrations/0012_monthly_usage/migration.sql`.
      3. New module `services/api/src/modules/metering/`:
         - `metering.module.ts`, `monthly-usage.service.ts` (recompute logic)
         - `monthly-usage.controller.ts` exposing
           `GET /api/projects/:projectId/usage?yearMonth=YYYY-MM`
           (defaults to current month in project tz). Returns
           `{ data: { yearMonth, trackedUsersMtd, emailsSentMtd,
           draftsGeneratedMtd, recomputedAt } }`.
         - Recompute aggregates from `TrackedUser` (count where `createdAt` in
           month), `EmailSendLog` (count where `sentAt` in month), and `Draft`
           (count where `createdAt` in month) — all per project, scoped by project
           timezone month boundaries computed via Luxon.
         - `monthly-usage.scheduler.ts` mirroring `trigger-rules.scheduler.ts`:
           BullMQ repeatable job named `monthly-usage-nightly`, cron schedule from
           env var `METERING_NIGHTLY_CRON` (default `0 3 * * *`, tz `'UTC'`),
           `removeOnComplete: 30`, `removeOnFail: 30`. Add a queue name to
           `services/api/src/queues/queue-names.ts`.
         - `monthly-usage.processor.ts` iterates active projects, upserts the row
           for current month via the unique constraint.
      4. Wire `MeteringModule` into `app.module.ts` imports list.
      5. Add `METERING_NIGHTLY_CRON` to `packages/shared/src/schemas/env.ts`
         (Zod) AND `.env.example`.
      6. Ownership check (`projectsService.getOwned`) on the GET endpoint.

      Stripe is explicitly NOT wired (success_criteria #5 / REQ-092).
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/0012_monthly_usage/migration.sql
      - services/api/src/modules/metering/metering.module.ts
      - services/api/src/modules/metering/monthly-usage.service.ts
      - services/api/src/modules/metering/monthly-usage.service.spec.ts
      - services/api/src/modules/metering/monthly-usage.controller.ts
      - services/api/src/modules/metering/monthly-usage.scheduler.ts
      - services/api/src/modules/metering/monthly-usage.processor.ts
      - services/api/src/modules/metering/monthly-usage.processor.spec.ts
      - services/api/src/modules/metering/monthly-usage.e2e-spec.ts
      - services/api/src/queues/queue-names.ts
      - services/api/src/app.module.ts
      - packages/shared/src/schemas/env.ts
      - .env.example
    depends_on: []
    verification: |
      - `prisma migrate dev` succeeds; new table has unique index on
        (project_id, year_month).
      - GET /api/projects/:projectId/usage returns 200 with the three counters
        and recomputedAt timestamp (or zeroed counters if cron has not yet run).
      - Recompute logic counts boundaries correctly in project timezone (verified
        by spec running with `TZ=UTC`).
      - JwtAuthGuard rejects unauthenticated calls; ownership check rejects
        cross-founder access with NotFoundException.
      - Lint, check-types, jest, jest:int, jest:e2e all pass.
    test_spec: |
      - monthly-usage.service.spec.ts: timezone-aware month boundary math; counts
        per project; idempotent upsert against the unique constraint.
      - monthly-usage.processor.spec.ts: nightly tick iterates active projects,
        upserts current-month row, sets recomputedAt.
      - monthly-usage.e2e-spec.ts: GET 200 envelope, 401 unauth, 404 cross-founder,
        default to current month when no query param.
    intake_ref: 'REQ-091'
    constraints:
      - 'All timestamps rendered in client timezone in the dashboard (storage remains UTC).'

  - id: settings-and-users-endpoints
    title: 'Add settings GET/PATCH and tracked-users LIST endpoints'
    description: |
      Backend-only. The Settings and Users dashboard shells need read/write APIs
      that do not exist yet. The wizard frontend (Task D) and dashboard shells
      (Task C) consume both. Doing them in one task because they share the
      `projects/:projectId/...` controller pattern, the `ProjectsService.getOwned`
      ownership check, and DTO/validation conventions.

      1. Settings endpoint
         - New module `services/api/src/modules/settings/` (imports
           `CryptoModule` for SMTP encryption).
         - `settings.controller.ts`: `GET /api/projects/:projectId/settings`,
           `PATCH /api/projects/:projectId/settings`. Returns the Setting row
           minus `smtpCredentialsEncrypted` raw bytes — instead a boolean
           `smtpConfigured` and the masked SMTP host/user if any.
         - `settings.service.ts`: upsert-on-PATCH (Setting is `@unique projectId`).
           Accepts partial updates of: `frequencyPreset`, `deadlineHours`,
           `quietHoursStart`, `quietHoursEnd`, `autoSendEnabled`, `fromAddress`,
           `replyTo`, and an optional `smtp: { host, port, user, pass, secure }` —
           when present, encrypt via `CryptoService` and store as
           `smtpCredentialsEncrypted` Bytes.
         - DTOs: `update-settings.dto.ts` with class-validator. `frequencyPreset`
           must be the Prisma `FrequencyPreset` enum; `deadlineHours` 1–72;
           `quietHoursStart`/`End` 0–23.
      2. Tracked-users LIST endpoint
         - Extend `tracked-users.controller.ts`: add
           `GET /api/projects/:projectId/tracked-users` with query DTO
           `{ lifecycleStage?, offset?, limit?, search? }`.
         - Returns paginated envelope.
         - Add a `tracked-users.service.ts` that wraps Prisma.

      Both routes covered by `JwtAuthGuard` (already global APP_GUARD).
    files:
      - services/api/src/modules/settings/settings.module.ts
      - services/api/src/modules/settings/settings.controller.ts
      - services/api/src/modules/settings/settings.service.ts
      - services/api/src/modules/settings/settings.service.spec.ts
      - services/api/src/modules/settings/dto/update-settings.dto.ts
      - services/api/src/modules/settings/settings.e2e-spec.ts
      - services/api/src/modules/tracked-users/tracked-users.controller.ts
      - services/api/src/modules/tracked-users/tracked-users.service.ts
      - services/api/src/modules/tracked-users/tracked-users.service.spec.ts
      - services/api/src/modules/tracked-users/dto/list-tracked-users.query.dto.ts
      - services/api/src/modules/tracked-users/tracked-users.e2e-spec.ts
      - services/api/src/app.module.ts
    depends_on: []
    verification: |
      - GET/PATCH /api/projects/:projectId/settings — 200 envelopes; PATCH
        upserts; SMTP creds encrypted at rest, never returned in responses;
        cross-founder request returns 404.
      - GET /api/projects/:projectId/tracked-users supports lifecycleStage filter,
        pagination, and search; returns 404 cross-founder.
      - Lint, check-types, jest, jest:int, jest:e2e all pass for the new files.
    test_spec: |
      - settings.service.spec.ts: upsert; SMTP encrypt via CryptoService;
        masking on read; rejects invalid frequencyPreset.
      - settings.e2e-spec.ts: PATCH 200 + persistence; PATCH 400 on invalid
        input; GET shape; cross-founder 404.
      - tracked-users.service.spec.ts: lifecycleStage filter; search by email
        (citext insensitivity); pagination math.
      - tracked-users.e2e-spec.ts: 200 envelope; 401 unauth; 404 cross-founder.
    intake_ref: 'REQ-080'
    constraints:
      - 'All timestamps rendered in client timezone in the dashboard (storage remains UTC).'
    integration: 'Dashboard REST (auth-gated)'

  - id: unsubscribe-public-page
    title: 'Add public unsubscribe confirmation page (frontend)'
    description: |
      Frontend-only. The email footer link that feature 08 generates points to
      `${WEB_URL}/unsubscribe/:token`. The SPA has no such route — the backend
      `POST /api/unsubscribe/:token` is implemented but unreachable from the
      user's browser without a UI.

      1. New public route `apps/web/src/routes/unsubscribe.tsx` (NOT under
         the Protected branch — added at top level alongside `/auth/*`).
         - On mount, takes the `:token` route param and immediately POSTs to
           `${VITE_API_URL}/unsubscribe/:token` with no body, no Authorization
           header.
         - Three render states: `submitting`, `success` (renders email + project
           name returned in response), `error` (renders error.code/message and a
           retry button).
         - No auth — the HMAC token is the sole credential.
      2. New `apps/web/src/lib/unsubscribe-client.ts` — single function
         `submitUnsubscribe(token: string)`.
      3. `apps/web/src/app.tsx` — register the new route at path
         `/unsubscribe/:token` outside the Protected branch.
    files:
      - apps/web/src/routes/unsubscribe.tsx
      - apps/web/src/routes/unsubscribe.test.tsx
      - apps/web/src/lib/unsubscribe-client.ts
      - apps/web/src/lib/unsubscribe-client.test.ts
      - apps/web/src/app.tsx
    depends_on: []
    verification: |
      - GET /unsubscribe/<valid-token> shows submitting → success and the email
        in the response.
      - GET /unsubscribe/<invalid-token> shows the API's
        `unsubscribe_token_invalid` error and a retry button.
      - Page renders without an auth token in localStorage (public route).
      - Lint + check-types + vitest pass.
    test_spec: |
      - unsubscribe-client.test.ts: POSTs to /api/unsubscribe/:token; no
        Authorization header; throws on non-OK with the API error message.
      - unsubscribe.test.tsx: submitting → success state; error path renders
        retry; renders without auth context.
    intake_ref: 'REQ-080'

  - id: dashboard-shells-and-shared-layout
    title: 'Add shared sidebar layout, Users/Settings/Analytics shells, dashboard clients'
    description: |
      Frontend-only. Establishes the founder-facing dashboard shell that wraps
      Queue (existing), Replies (existing), Users (new), Settings (new),
      Analytics (new). Existing routes are migrated to render inside the new
      layout component without duplicating their internal logic.

      1. New shared layout: `apps/web/src/components/dashboard-layout.tsx`.
         Sidebar with links: Queue, Users, Replies, Settings, Analytics.
         Reads active project from `localStorage[arm.activeProjectId]`. Shows
         project name + a project-switcher dropdown. Logout button. Wrap
         content via `<Outlet />`.
      2. New routes:
         - `users.tsx` — table of TrackedUser rows filtered by lifecycle stage.
         - `settings.tsx` — form (auto-send toggle, deadline hours, quiet hours,
           frequency preset, SMTP host/port/user/pass, from-address, reply-to).
           Saves via PATCH. "Send test email" button calling existing endpoint.
         - `analytics.tsx` — three counter cards (`tracked_users_mtd`,
           `emails_sent_mtd`, `drafts_generated_mtd`) plus `recomputedAt`
           rendered via `formatInClientZone` from `apps/web/src/lib/date-utils.ts`
           (success_criteria #6).
      3. New API clients: `users-client.ts`, `settings-client.ts`,
         `usage-client.ts` (mirror `drafts-client.ts`).
      4. `apps/web/src/app.tsx` — refactor `/projects` Protected branch so its
         children (queue, replies, replies/:id, users, settings, analytics) are
         children of a layout-route element wrapping `<Protected />`. The
         /projects index (ProjectsPicker) stays outside the dashboard chrome.
      5. Polish: queue.tsx + replies.tsx remove redundant in-page nav links now
         that the sidebar covers nav.
    files:
      - apps/web/src/components/dashboard-layout.tsx
      - apps/web/src/components/dashboard-layout.test.tsx
      - apps/web/src/routes/projects/users.tsx
      - apps/web/src/routes/projects/users.test.tsx
      - apps/web/src/routes/projects/settings.tsx
      - apps/web/src/routes/projects/settings.test.tsx
      - apps/web/src/routes/projects/analytics.tsx
      - apps/web/src/routes/projects/analytics.test.tsx
      - apps/web/src/lib/users-client.ts
      - apps/web/src/lib/users-client.test.ts
      - apps/web/src/lib/settings-client.ts
      - apps/web/src/lib/settings-client.test.ts
      - apps/web/src/lib/usage-client.ts
      - apps/web/src/lib/usage-client.test.ts
      - apps/web/src/app.tsx
      - apps/web/src/routes/projects/queue.tsx
      - apps/web/src/routes/projects/replies.tsx
    depends_on:
      - settings-and-users-endpoints
      - monthly-usage-and-cron
    verification: |
      - All five routes (queue, users, replies, settings, analytics) reachable
        under `/projects/...` behind the auth guard with the shared sidebar.
      - Settings PATCH round-trips and reflects across reloads.
      - Analytics renders the three MonthlyUsage counters + recomputedAt
        rendered via formatInClientZone (date-utils.ts).
      - Lint + check-types + vitest pass for all new and modified web files.
    test_spec: |
      - dashboard-layout.test.tsx: renders nav links, highlights active route,
        switch-project button navigates to /projects.
      - users.test.tsx: lists rows; lifecycleStage filter; empty state.
      - settings.test.tsx: form pre-filled from GET; PATCH submits; SMTP password
        is write-only (never displays existing); validation errors surface.
      - analytics.test.tsx: three counter cards present; recomputedAt rendered
        through `formatInClientZone`.
      - users-client / settings-client / usage-client tests: Authorization
        header, envelope unwrap, error mapping.
    intake_ref: 'REQ-081, REQ-082'
    constraints:
      - 'All timestamps rendered in client timezone in the dashboard (storage remains UTC).'
    integration: 'Dashboard REST (auth-gated)'

  - id: onboarding-wizard
    title: 'Add 8-step onboarding wizard frontend with persisted state'
    description: |
      Frontend-only. Orchestrates existing backend endpoints + the new settings
      PATCH (Task B). Persists per-step wizard state to
      `localStorage[arm.onboarding.<projectId>]` so refresh resumes mid-flow.
      On step 8 success, sets `arm.activeProjectId` and navigates to
      `/projects/queue` with autopilot ON (REQ-080).

      Routes (each step is its own URL for shareability + refresh):
        1. /onboarding/project       — name + timezone → POST /api/projects
        2. /onboarding/site-read     — homepage URL → POST .../onboarding/auto-import
                                       → preview extracted ProductFacts
        3. /onboarding/kb            — confirm/edit ProductFacts → PATCH .../product-facts
                                       → optional add additional KB sources
        4. /onboarding/key-actions   — define KeyAction rows → POST /key-actions
        5. /onboarding/frequency     — frequencyPreset radio → PATCH /settings
        6. /onboarding/email-smtp    — fromAddress + SMTP → PATCH /settings
        7. /onboarding/api-key       — POST /api-keys, show plaintext token once
        8. /onboarding/test-email    — POST .../settings/test-email; on { ok }
                                       redirect to /projects/queue.

      A single `OnboardingWizard` shell renders step indicator + Outlet; each
      step uses a shared `useWizardState(projectId)` hook backed by localStorage.

      Top-level: if user has zero projects, redirect to /onboarding/project. If
      user has projects but wizard state is incomplete, surface a "Resume
      onboarding" banner (no forced redirect).
    files:
      - apps/web/src/routes/onboarding/_wizard-shell.tsx
      - apps/web/src/routes/onboarding/_wizard-shell.test.tsx
      - apps/web/src/routes/onboarding/step-1-project.tsx
      - apps/web/src/routes/onboarding/step-1-project.test.tsx
      - apps/web/src/routes/onboarding/step-2-site-read.tsx
      - apps/web/src/routes/onboarding/step-2-site-read.test.tsx
      - apps/web/src/routes/onboarding/step-3-kb.tsx
      - apps/web/src/routes/onboarding/step-3-kb.test.tsx
      - apps/web/src/routes/onboarding/step-4-key-actions.tsx
      - apps/web/src/routes/onboarding/step-4-key-actions.test.tsx
      - apps/web/src/routes/onboarding/step-5-frequency.tsx
      - apps/web/src/routes/onboarding/step-5-frequency.test.tsx
      - apps/web/src/routes/onboarding/step-6-email-smtp.tsx
      - apps/web/src/routes/onboarding/step-6-email-smtp.test.tsx
      - apps/web/src/routes/onboarding/step-7-api-key.tsx
      - apps/web/src/routes/onboarding/step-7-api-key.test.tsx
      - apps/web/src/routes/onboarding/step-8-test-email.tsx
      - apps/web/src/routes/onboarding/step-8-test-email.test.tsx
      - apps/web/src/lib/onboarding-client.ts
      - apps/web/src/lib/onboarding-client.test.ts
      - apps/web/src/lib/use-wizard-state.ts
      - apps/web/src/lib/use-wizard-state.test.ts
      - apps/web/src/app.tsx
      - apps/web/src/routes/projects/index.tsx
    depends_on:
      - settings-and-users-endpoints
    verification: |
      - All 8 routes reachable in order; each step persists scratch state to
        localStorage and resumes after refresh.
      - Step-8 success redirects to `/projects/queue` with `arm.activeProjectId`
        set; queue shows autopilot ON (Setting.autoSendEnabled defaults true).
      - Lint + check-types + vitest pass.
    test_spec: |
      - use-wizard-state.test.ts: read/write/reset; isolation per projectId.
      - step-1 .. step-8 .test.tsx: each renders, validates inputs, calls the
        right client function, persists scratch state, advances on success.
      - _wizard-shell.test.tsx: step indicator highlights current step;
        clicking a previously-completed step navigates back; cannot jump
        forward beyond highest reached step.
      - onboarding-client.test.ts: Authorization, envelope unwrap, error map.
    intake_ref: 'REQ-080, REQ-021'
    constraints:
      - 'All timestamps rendered in client timezone in the dashboard (storage remains UTC).'
    integration: 'Dashboard REST (auth-gated), Homepage + /pricing fetch during onboarding auto-import'

execution_order:
  - monthly-usage-and-cron
  - settings-and-users-endpoints
  - unsubscribe-public-page
  - dashboard-shells-and-shared-layout
  - onboarding-wizard

risks:
  - 'DeliverabilityMetric is listed in feature.yaml domain_entities but the goal explicitly defers the deliverability dashboard. No task plans for it; carried into a later release.'
  - 'Open/click tracking and link wrapping are out of scope. EmailSendLog.status transitions beyond `sent` are not exercised.'
  - 'Stripe is out of scope (REQ-092). MonthlyUsage is built independent of pricing.'
  - 'Settings PATCH introduces an SMTP credentials write-path. Plain-text SMTP password must NEVER be stored or returned — encrypt via existing CryptoService and return only `{ smtpConfigured }` plus optional masked host. A regression here is a security incident.'
  - 'The wizard has 8 sequential routes; any client error breaks the flow. Each step must surface backend error.code and let the founder retry without losing scratch state.'
  - 'Onboarding `/auto-import` does an HTTP outbound to the founder homepage; LLM extraction can fail. Step 2 must allow skipping auto-import and proceeding to step 3 with manual ProductFacts entry.'
  - 'Per-project nightly recompute scans TrackedUser + EmailSendLog + Draft. For high-volume projects this could be slow; index review out of scope here.'

assumptions:
  - 'Setting.autoSendEnabled defaults to true at the Prisma level (already set in 0007 migration), so step 8 lands on Queue with autopilot ON without an explicit PATCH.'
  - '`apps/web/src/lib/date-utils.ts` already exists; success_criteria #6 is a verification check, not a build task.'
  - 'Backend POST /api/unsubscribe/:token is shipped (feature 08). Feature 10 adds only the frontend page.'
  - 'Existing endpoints used by the wizard (project create, auto-import, product-facts, key-actions, api-keys, test-email) are stable.'
  - '`ProjectsService.getOwned(founderId, projectId)` is the canonical ownership check shape and throws NotFoundException to avoid existence leakage.'
  - 'BullMQ + queue-names.ts pattern (used by trigger-rules.scheduler.ts) is the right primitive for the nightly recompute cron.'
  - 'DashboardLayout owns sidebar nav; existing queue.tsx and replies.tsx self-render some chrome that the polish edits in Task D will trim, preserving all existing logic.'

coverage:
  - requirement_id: 'REQ-080'
    text: '8-step onboarding wizard runs end-to-end, lands on Queue, autopilot ON'
    covered_by: [onboarding-wizard, dashboard-shells-and-shared-layout, unsubscribe-public-page]
  - requirement_id: 'REQ-081'
    text: 'Queue, Users, Settings, Replies, Analytics shells reachable under auth'
    covered_by: [dashboard-shells-and-shared-layout]
  - requirement_id: 'REQ-082'
    text: 'Analytics shell renders MonthlyUsage rollup (minimal funnel)'
    covered_by: [monthly-usage-and-cron, dashboard-shells-and-shared-layout]
  - requirement_id: 'REQ-091'
    text: 'MonthlyUsage table + nightly cron, populated from day one independent of pricing'
    covered_by: [monthly-usage-and-cron]
  - requirement_id: 'REQ-021'
    text: 'Onboarding auto-imports homepage + /pricing, surfaces extracted facts for correction'
    covered_by: [onboarding-wizard]

lint_commands:
  - 'pnpm --filter @ai-revenue-manager/shared lint'
  - 'pnpm --filter @ai-revenue-manager/api lint'
  - 'pnpm --filter @ai-revenue-manager/web lint'
  - 'pnpm --filter @ai-revenue-manager/shared check-types'
  - 'pnpm --filter @ai-revenue-manager/api check-types'
  - 'pnpm --filter @ai-revenue-manager/web check-types'

test_commands:
  - 'pnpm --filter @ai-revenue-manager/shared test'
  - 'pnpm --filter @ai-revenue-manager/api test'
  - 'pnpm --filter @ai-revenue-manager/api test:int'
  - 'pnpm --filter @ai-revenue-manager/api test:e2e'
  - 'pnpm --filter @ai-revenue-manager/web test'

test_coverage_pct: 1.0
```
