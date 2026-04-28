# Plan — feature 07-draft-queue

**Feature:** Draft Queue (3h deadline, quiet hours, 20/h throttle, founder actions)
**Release:** 2026-04-24-foundations
**Generated:** 2026-04-28T09:10:30Z
**Plan model:** opus
**Worktree:** `../.ai-followups-worktrees/07-draft-queue`
**Branch:** `feature/07-draft-queue`
**branch_point:** `1b377e69c063e6fe4032e76be14919d9f35b3125`

## Decomposition summary

5 tasks, strictly linear DAG (1 → 2 → 3 → 4 → 5).

```yaml
# plan output
tasks:
  - id: setting-extend-schema-and-shared-types
    title: "Extend Setting schema (auto_send_enabled, from_address, reply_to, smtp_credentials_encrypted) + flip deadline default"
    description: |
      Foundation task. Update the existing Setting model in Prisma to add the
      autopilot + email-envelope columns this feature needs (encryption LOGIC
      lands in feature 08 — feature 07 only adds the column shape):

        - autoSendEnabled  Boolean @default(true)  @map("auto_send_enabled")
        - fromAddress      String? @map("from_address")
        - replyTo          String? @map("reply_to")
        - smtpCredentialsEncrypted Bytes? @map("smtp_credentials_encrypted")
          (Bytes chosen over String — AES-256-GCM ciphertext + IV + tag is
          opaque binary; no base64 round-trip cost.)

      Flip the default for `deadlineHours` from 24 → 3 to match REQ-051. The
      `quietHoursStart=22`, `quietHoursEnd=8`, and `frequencyPreset=balanced`
      defaults are already correct from feature 06 — leave them alone.

      Generate a Prisma migration that:
        1. Adds the four new columns.
        2. Alters the deadlineHours default to 3 for new rows. Existing rows
           remain at 24 (no data migration; setting will be configurable in
           the UI/API task below).

      Mirror updates in `packages/shared/src/types/draft.ts` if the
      DeadlineHoursAllowed enum needs to be exported. Use refined number:
      `z.number().refine(v => [1,2,3,4,8,24].includes(v))`.

      Add a `DeadlineHours` Zod schema and re-export from `packages/shared/src/index.ts`.
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/<timestamp>_extend_setting_for_draft_queue/migration.sql
      - packages/shared/src/types/draft.ts
      - packages/shared/src/types/draft.spec.ts
      - packages/shared/src/index.ts
    depends_on: []
    verification: |
      - `pnpm --filter @ai-revenue-manager/api db:generate` succeeds.
      - `pnpm --filter @ai-revenue-manager/api db:migrate` applies the
        migration cleanly against a fresh database.
      - The generated Prisma client exposes `setting.autoSendEnabled`,
        `setting.fromAddress`, `setting.replyTo`, `setting.smtpCredentialsEncrypted`.
      - `DeadlineHours` Zod schema rejects 5 and accepts 1, 2, 3, 4, 8, 24.
    test_spec: |
      - packages/shared/src/types/draft.spec.ts: covers the new DeadlineHours
        Zod schema (accepts allowed values, rejects others, parses string
        inputs as numbers).
      - services/api/test/setting-defaults.int-spec.ts (jest-int): inserts a
        Setting via Prisma without specifying defaults and asserts
        autoSendEnabled === true, deadlineHours === 3, quietHoursStart === 22,
        quietHoursEnd === 8, frequencyPreset === 'balanced',
        fromAddress === null, replyTo === null,
        smtpCredentialsEncrypted === null.
    intake_ref: "REQ-051, REQ-052"
    constraints:
      - "Autopilot default ON. Deadline default 3h, configurable {1,2,3,4,8,24}h."
      - "All timestamps stored in UTC (TIMESTAMPTZ)."

  - id: drafts-module-deadline-cron-and-throttle
    title: "drafts-deadline cron + 20/h throttle + quiet-hours combiner (DraftsModule)"
    description: |
      Create a brand-new `services/api/src/modules/drafts/` module that owns
      both the BullMQ producer/consumer for `QueueName.DraftsDeadline` AND
      the founder-action service used by the controller in the next task.
      Mirror the trigger-engine pattern — keep this isolated from
      AiEngineModule (no circular imports).

      Files inside the module:

        drafts.module.ts
          - imports: PrismaModule, BullModule.registerQueue({ name: QueueName.DraftsDeadline })
          - providers: DraftsDeadlineScheduler, DraftsDeadlineProcessor,
            DraftSenderService, QuietHoursCombiner, DraftActionsService
          - exports: DraftActionsService (consumed by DraftsController)

        drafts-deadline.scheduler.ts
          - OnModuleInit registers a BullMQ repeatable job with
            `repeat: { pattern: '* * * * *', tz: 'UTC' }` (every minute) and
            jobId = DRAFTS_DEADLINE_JOB_NAME = 'drafts-deadline-tick'.
          - Mirror trigger-rules.scheduler.ts shape exactly.

        drafts-deadline.processor.ts
          - @Processor(QueueName.DraftsDeadline, { concurrency: 1 })
          - On each tick:
            1. Find all active projects (status='active').
            2. For each project, fetch its Setting (defaults applied if
               null/missing).
            3. If `setting.autoSendEnabled === false` (autopilot OFF):
               UPDATE Draft SET status='expired' WHERE projectId=$1
               AND status='pending' AND deadline_at <= now();
               continue (no send attempt). Drafts are DISCARDED, never piled up.
            4. If autopilot ON:
               a. Compute hourly window: count drafts with status='auto_sent'
                  for this project where sentAt >= now() - 1h. budget = 20 - count.
                  Skip if budget <= 0 (REQ-055).
               b. Select up to `budget` drafts where projectId=$1 AND
                  status='pending' AND deadline_at <= now(),
                  ORDER BY trackedUser.engagementScore DESC, deadline_at ASC.
                  Limit `budget`. (Use a Prisma query with relation include
                  + manual sort, OR a raw SQL query with JOIN — choose the
                  raw SQL path for correctness; document the choice in a
                  comment.)
               c. For each selected draft:
                    - Run quiet-hours combiner (next task entry); if the
                      current instant is inside EITHER the project quiet
                      window OR the user-local night hours (22:00–08:00 in
                      TrackedUser.timezone), bump deadline_at to next valid
                      send instant via `combineQuietHours(...)` and skip
                      the send for this tick.
                    - Otherwise flip status='auto_sent', sentAt=now().
                      DOCUMENT THE SEAM: a comment in the code clarifies
                      that this feature ONLY flips the status; feature 08
                      picks up auto_sent rows and dispatches via SMTP.
            5. Logs per-project counts (sent, expired, skipped_quiet,
               skipped_throttle).

        quiet-hours.combiner.ts
          - export function combineQuietHours(
              candidate: DateTime,
              projectTz: string,
              userTz: string | null,
              projectQuietStart: number,
              projectQuietEnd: number,
              userNightStart = 22,
              userNightEnd = 8,
            ): DateTime
          - Strategy: call pushOutOfQuietHours twice and take the LATER of
            the two results. If the result is still inside one of the two
            windows (because pushing out of one bumped INTO the other),
            iterate up to 2 more times with a hard cap. Fall back to UTC if
            userTz is null (skip user-local check). All math in Luxon, return UTC.
          - Reuses pushOutOfQuietHours from
            services/api/src/modules/ai-engine/quiet-hours.ts — IMPORT, do
            not duplicate.

        drafts-deadline.constants.ts
          - DRAFTS_DEADLINE_JOB_NAME = 'drafts-deadline-tick'

      Wire DraftsModule into AppModule (services/api/src/app.module.ts) AFTER
      AiEngineModule (so the constant import path is valid even if
      AiEngineModule changes).
    files:
      - services/api/src/modules/drafts/drafts.module.ts
      - services/api/src/modules/drafts/drafts-deadline.scheduler.ts
      - services/api/src/modules/drafts/drafts-deadline.processor.ts
      - services/api/src/modules/drafts/drafts-deadline.constants.ts
      - services/api/src/modules/drafts/quiet-hours.combiner.ts
      - services/api/src/modules/drafts/quiet-hours.combiner.spec.ts
      - services/api/src/modules/drafts/drafts-deadline.processor.spec.ts
      - services/api/src/modules/drafts/CLAUDE.md
      - services/api/src/app.module.ts
    depends_on:
      - setting-extend-schema-and-shared-types
    verification: |
      - `pnpm --filter @ai-revenue-manager/api lint` clean.
      - `pnpm --filter @ai-revenue-manager/api check-types` clean.
      - `pnpm --filter @ai-revenue-manager/api test` green for both new spec files.
      - On boot: a single repeatable job appears under
        QueueName.DraftsDeadline with cron pattern '* * * * *'.
      - When run with autopilot OFF for a project, due pending drafts are
        flipped to 'expired', not 'auto_sent'.
      - When 25 due pending drafts exist and budget=20, exactly 20 are
        flipped to 'auto_sent' and the remaining 5 stay 'pending', selected
        by engagement_score DESC.
      - When the current instant is inside project quiet hours, no draft
        for that project is auto-sent in this tick; deadline_at is bumped
        to next valid send instant.
    test_spec: |
      - drafts-deadline.processor.spec.ts: covers (a) autopilot-OFF expiry path,
        (b) 20/hour throttle picks top-N by engagement_score desc, (c) hour
        boundary correctness (drafts sent 61min ago do NOT count), (d) quiet-
        hours skip path bumps deadline_at instead of sending, (e) status
        transition pending→auto_sent persists sentAt.
      - quiet-hours.combiner.spec.ts: covers (a) project window only,
        (b) user-local window only, (c) both windows overlapping, (d) push
        out of project bumps INTO user window then re-pushes, (e) userTz
        null falls back to project-only check.
    constraints:
      - "Global throttle: max 20 drafts/hour per project; prioritise by engagement score."
      - "Quiet hours default 22:00–08:00 in client timezone; no sends inside window."
      - "Send-time logic must also respect each user's own timezone (per-user night hours)."
      - "Luxon only; never new Date(string) for scheduled send times."
      - "Drafts on autopilot-OFF are discarded (status=expired), never piled."
    integration: "draft-deadline-tick (cron_internal, every minute) — services/api scheduler → services/api draft-sender — entities: Draft. NOTE: this feature flips status pending→auto_sent only; feature 08 dispatches SMTP."
    intake_ref: "REQ-053, REQ-055, REQ-102"

  - id: drafts-controller-founder-actions
    title: "Drafts REST controller — list + 4 founder actions (approve / edit / postpone / skip)"
    description: |
      Add a controller + service + DTOs for the four founder-driven status
      transitions, plus a paginated listing of drafts for the queue UI.
      Mirror the projects module shape exactly (controller delegates to
      service, service uses PrismaService, DTOs validate via class-validator).

      Routes (all under /api global prefix, JWT-guarded; auth check verifies
      founder owns the project that owns the draft):

        GET    /projects/:projectId/drafts?status=...&offset=0&limit=50
        POST   /drafts/:id/approve     (pending|edited → approved)
        PATCH  /drafts/:id             (pending|approved → edited; persists editedAt + DraftEditAudit)
        POST   /drafts/:id/postpone    (pending → postponed; recompute deadline_at via combineQuietHours)
        POST   /drafts/:id/skip        (pending|approved|edited → skipped; never sends)

      Schema additions (small migration; non-overlapping with task 1):

        Draft model:
          editedAt    DateTime? @map("edited_at") @db.Timestamptz
          postponedAt DateTime? @map("postponed_at") @db.Timestamptz
          skippedAt   DateTime? @map("skipped_at") @db.Timestamptz

        New model DraftEditAudit:
          id          uuid PK
          draftId     uuid FK
          founderId   uuid FK
          changes     jsonb
          createdAt   timestamptz default now()
          @@index([draftId, createdAt])
    files:
      - services/api/src/modules/drafts/drafts.controller.ts
      - services/api/src/modules/drafts/drafts.service.ts
      - services/api/src/modules/drafts/dto/list-drafts.query.dto.ts
      - services/api/src/modules/drafts/dto/edit-draft.dto.ts
      - services/api/src/modules/drafts/dto/postpone-draft.dto.ts
      - services/api/src/modules/drafts/drafts.service.spec.ts
      - services/api/src/modules/drafts/drafts.e2e-spec.ts
      - services/api/src/modules/drafts/drafts.module.ts
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/<timestamp>_draft_audit_columns_and_edit_audit/migration.sql
    depends_on:
      - drafts-module-deadline-cron-and-throttle
    verification: |
      - lint + check-types clean.
      - api test + int-spec suite green.
      - GET /projects/:id/drafts returns paginated envelope.
      - POST /drafts/:id/approve transitions pending → approved; idempotent.
      - PATCH /drafts/:id writes DraftEditAudit row + sets editedAt.
      - POST /drafts/:id/postpone calls combineQuietHours and bumps deadline_at; sets postponedAt.
      - POST /drafts/:id/skip never results in a send.
      - 422 / 404 returned for invalid transitions / non-owned drafts.
    test_spec: |
      - drafts.service.spec.ts: covers all four action methods — happy path,
        invalid transition, ownership failure, idempotent re-approve.
      - drafts.e2e-spec.ts: end-to-end through controller for each route
        (list with status filter + pagination meta; approve; edit including
        DraftEditAudit row creation; postpone applying combineQuietHours;
        skip is terminal).
    intake_ref: "REQ-050, REQ-054"
    constraints:
      - "All timestamps stored UTC (TIMESTAMPTZ)."
      - "Postponing extends deadline_at; skipping sets status=skipped and never sends."
      - "Editing persists edited_at + audit of changes."
    integration: "browser_call — Dashboard REST (auth-gated) — apps/web → services/api — entities: Draft, Setting"

  - id: web-shadcn-bootstrap-and-queue-ui
    title: "Bootstrap minimal shadcn components + Queue route with countdown, status chip, and 4 actions"
    description: |
      The repo has the shadcn registry config (`components.json`) and a
      `cn()` helper, but ZERO components installed. This task adds the
      minimal set needed for the queue UI and ships the route.

      Step A — install shadcn components (added under
      `apps/web/src/components/ui/`):
        - button, badge, card, dialog, dropdown-menu, input, textarea, label
      Hand-copy from shadcn-ui v2 New York preset, adapted to repo's
      Tailwind config. Pure-presentational, using `cn()` util.

      Step B — add the queue route at `apps/web/src/routes/projects/queue.tsx`:
        - Reads activeProjectId from localStorage (key 'arm.activeProjectId').
        - Fetches GET /projects/:id/drafts?status=pending&limit=50 every 10s.
        - Live countdown (1-second interval) showing deadline_at - now() in HH:MM:SS via Luxon Duration.
        - Status chip (Badge) with distinct color per status (8 statuses).
        - Per-row actions (DropdownMenu): Approve / Edit (Dialog) / Postpone (Dialog with hours selector) / Skip (confirm Dialog).
        - All API calls via new `apps/web/src/lib/drafts-client.ts`.
        - All date math via Luxon — never new Date(string).

      Step C — accessibility / smoke:
        - Each action button has clear aria-label.
        - Countdown text uses role='status' aria-live='polite'.

      OUT OF SCOPE: full Settings UI for deadline_hours selector — that's
      feature 11. The API is what closes SC2.
    files:
      - apps/web/src/components/ui/button.tsx
      - apps/web/src/components/ui/badge.tsx
      - apps/web/src/components/ui/card.tsx
      - apps/web/src/components/ui/dialog.tsx
      - apps/web/src/components/ui/dropdown-menu.tsx
      - apps/web/src/components/ui/input.tsx
      - apps/web/src/components/ui/textarea.tsx
      - apps/web/src/components/ui/label.tsx
      - apps/web/src/routes/projects/queue.tsx
      - apps/web/src/routes/projects/queue.test.tsx
      - apps/web/src/lib/drafts-client.ts
      - apps/web/src/lib/drafts-client.test.ts
      - apps/web/src/app.tsx
      - apps/web/package.json
    depends_on:
      - drafts-controller-founder-actions
    verification: |
      - web lint + check-types clean.
      - web test green for new specs.
      - Visiting /projects/queue (logged in, with activeProjectId in
        localStorage and at least one pending draft) renders Cards + status
        Badges + live countdown + 4 working action buttons.
      - All 8 DraftStatus values render with distinct Badge colors.
    test_spec: |
      - queue.test.tsx (vitest + Testing Library): mocks fetch, renders
        route with two pending drafts, asserts (a) countdown decrements
        with fake timers, (b) all 8 status chips render distinctly, (c)
        Approve POSTs correctly, (d) Postpone Dialog submits with hours,
        (e) Skip confirmation calls /skip.
      - drafts-client.test.ts: thin wrapper unit tests (Bearer header,
        4xx error envelope shape, response unwrapping).
    intake_ref: "REQ-050, REQ-054"
    integration: "browser_call — Dashboard REST (auth-gated) — apps/web → services/api"

  - id: success-criteria-coverage-int-spec
    title: "End-to-end integration test wiring all 7 success criteria"
    description: |
      A single jest-int spec file under
      `services/api/test/draft-queue-success-criteria.int-spec.ts` that
      asserts each numbered success criterion against a real Postgres +
      real BullMQ. This is the consolidated acceptance gate for the feature.

      Coverage matrix (one describe block per SC):
        SC1: defaults round-trip — fresh setting → expected defaults.
        SC2: deadline_hours all 6 values accepted; deadline cron honors new value.
        SC3: pending past deadline → auto_sent under autopilot ON; → expired under autopilot OFF.
        SC4: combined quiet-hours gate (project tz=LA, user tz=Tokyo, time inside user night only) → no send + bump.
        SC5: 25 due pending drafts with varied engagement_score → exactly 20 sent, score-desc order.
        SC6: HTTP smoke — GET drafts envelope; each POST endpoint transitions correctly.
        SC7: postpone moves deadline_at forward; skip sets status=skipped; subsequent tick does NOT send.

      Use a controllable Luxon "now" injection (Date.now stub or a
      ClockService) so deadline math is deterministic. If an existing
      test-clock helper exists in the repo, reuse it; otherwise add one as
      a small helper under `services/api/src/common/clock/`.
    files:
      - services/api/test/draft-queue-success-criteria.int-spec.ts
      - services/api/src/common/clock/clock.service.ts
      - services/api/src/common/clock/clock.service.spec.ts
    depends_on:
      - drafts-controller-founder-actions
      - web-shadcn-bootstrap-and-queue-ui
    verification: |
      - All seven `describe('SC*')` blocks pass.
      - Test runs with TZ=UTC.
    test_spec: |
      - draft-queue-success-criteria.int-spec.ts: 7 describe blocks
        (SC1..SC7) mapping 1:1 to success criteria.
      - clock.service.spec.ts: covers `nowUtc()` returns stubbed time in
        tests and real `DateTime.utc()` in prod mode.
    intake_ref: "REQ-050, REQ-051, REQ-052, REQ-053, REQ-054, REQ-055, REQ-102"
    constraints:
      - "Tests run with TZ=UTC."

execution_order:
  - setting-extend-schema-and-shared-types
  - drafts-module-deadline-cron-and-throttle
  - drafts-controller-founder-actions
  - web-shadcn-bootstrap-and-queue-ui
  - success-criteria-coverage-int-spec

risks:
  - "The existing Setting in schema.prisma has `deadlineHours` defaulting to 24, not 3. The migration in task 1 must alter the default WITHOUT touching existing rows; if any data migration is misapplied, projects already onboarded will see their deadlines silently change. Mitigation: ALTER COLUMN ... SET DEFAULT 3 only — no UPDATE statement."
  - "20-drafts/hour throttle is implemented as a per-tick top-N selection rather than a token bucket. If two ticks land within the same minute (BullMQ retries, clock skew), counting drafts already auto_sent within the past 1h via sentAt is the safety net. Mitigation: rely on `WHERE sent_at >= NOW() - INTERVAL '1 hour'` + concurrency:1 on the processor."
  - "combineQuietHours can theoretically loop if two windows fully cover 24h (impossible with current defaults, but configurable). The combiner caps iterations at 3 and falls back to 'now + 8h' on overflow with a warning log. Document this in the helper's TSDoc."
  - "The processor flips status pending → auto_sent but does NOT actually send. Feature 08 picks up auto_sent rows. Until feature 08 ships, drafts that hit deadline are visibly 'auto_sent' but no email goes out. Acceptable for foundations sequencing — call it out in DraftsModule CLAUDE.md."
  - "shadcn components are hand-copied (no CLI invocation in a sandboxed worktree). Risk of drift from upstream shadcn updates. Mitigation: pin exact files, add 'do not edit, mirror upstream' comment block."
  - "Per-user TZ (TrackedUser.timezone) is nullable — many users will lack timezone until GeoIP runs (later release). The combiner falls back to project-only quiet hours when userTz is null; document this seam."

assumptions:
  - "BullMQ is registered globally and QueueName.DraftsDeadline exists. New module only needs BullModule.registerQueue({ name: DraftsDeadline }) for decorators to resolve."
  - "PrismaService is exported via PrismaModule and consumed by other modules without re-export ceremony."
  - "Existing JwtAuthGuard pattern (via @CurrentFounder() decorator) is the auth pattern to mirror. Founder-owns-project ownership check in service layer."
  - "Settings UI changes (the dropdown for {1,2,3,4,8,24}h) are in feature 11 (full settings form). Feature 07 only ships the API + Zod schema for it."
  - "Date math anywhere uses Luxon, never `new Date(string)`."
  - "Prisma migration timestamps will be auto-generated; the placeholder `<timestamp>` is illustrative."

coverage:
  - requirement_id: "SC1"
    text: "Setting defaults: auto_send_enabled=true, deadline_hours=3, quiet_hours_start=22, quiet_hours_end=8, frequency_preset=balanced (closes REQ-051, REQ-052, REQ-053)."
    covered_by: [setting-extend-schema-and-shared-types, success-criteria-coverage-int-spec]
  - requirement_id: "SC2"
    text: "deadline_hours configurable to {1,2,3,4,8,24} via Settings UI/API."
    covered_by: [setting-extend-schema-and-shared-types, success-criteria-coverage-int-spec]
  - requirement_id: "SC3"
    text: "drafts-deadline cron runs every minute, transitions pending→auto_sent at deadline; expired drafts on autopilot OFF are discarded."
    covered_by: [drafts-module-deadline-cron-and-throttle, success-criteria-coverage-int-spec]
  - requirement_id: "SC4"
    text: "Quiet hours gate combines project Setting.quiet_hours_* AND per-user night hours (22-8 in TrackedUser.timezone)."
    covered_by: [drafts-module-deadline-cron-and-throttle, success-criteria-coverage-int-spec]
  - requirement_id: "SC5"
    text: "Global throttle enforces 20 drafts/hour per project, top-N by engagement_score desc."
    covered_by: [drafts-module-deadline-cron-and-throttle, success-criteria-coverage-int-spec]
  - requirement_id: "SC6"
    text: "Queue UI lists pending drafts with countdown, status chip (8 statuses), per-draft actions."
    covered_by: [drafts-controller-founder-actions, web-shadcn-bootstrap-and-queue-ui, success-criteria-coverage-int-spec]
  - requirement_id: "SC7"
    text: "Postponing extends deadline_at; skipping sets status=skipped and never sends; editing persists edited_at + audit."
    covered_by: [drafts-controller-founder-actions, success-criteria-coverage-int-spec]
  - requirement_id: "REQ-050"
    text: "Founder reviews drafts in a queue with the four actions."
    covered_by: [drafts-controller-founder-actions, web-shadcn-bootstrap-and-queue-ui]
  - requirement_id: "REQ-051"
    text: "Autopilot ON default, deadline 3h."
    covered_by: [setting-extend-schema-and-shared-types, drafts-module-deadline-cron-and-throttle]
  - requirement_id: "REQ-052"
    text: "Deadline configurable to {1,2,3,4,8,24}h."
    covered_by: [setting-extend-schema-and-shared-types]
  - requirement_id: "REQ-053"
    text: "Quiet hours 22:00–08:00 in client TZ; no sends inside window."
    covered_by: [drafts-module-deadline-cron-and-throttle]
  - requirement_id: "REQ-054"
    text: "Eight draft statuses (pending/approved/edited/auto_sent/postponed/skipped/escalated/expired) and four founder actions."
    covered_by: [drafts-controller-founder-actions, web-shadcn-bootstrap-and-queue-ui]
  - requirement_id: "REQ-055"
    text: "Global throttle: 20 drafts/hour per project, prioritise by engagement score."
    covered_by: [drafts-module-deadline-cron-and-throttle]
  - requirement_id: "REQ-102"
    text: "Send-time logic respects each user's own timezone (per-user night hours)."
    covered_by: [drafts-module-deadline-cron-and-throttle]

lint_commands:
  - "pnpm --filter @ai-revenue-manager/api lint"
  - "pnpm --filter @ai-revenue-manager/api check-types"
  - "pnpm --filter @ai-revenue-manager/web lint"
  - "pnpm --filter @ai-revenue-manager/web check-types"

test_commands:
  - "pnpm --filter @ai-revenue-manager/api test"
  - "pnpm --filter @ai-revenue-manager/web test"

test_coverage_pct: 1.0
```
