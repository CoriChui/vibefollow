# Verification — feature 07-draft-queue

**Verified at:** 2026-04-28T11:54:11Z
**Verify model:** haiku
**Worktree HEAD at verify:** c8a6cb5 (after Phase 4 hook-gate amend)
**branch_point:** 1b377e69c063e6fe4032e76be14919d9f35b3125

```yaml
passed: true

results:
  - criterion: "Setting defaults: auto_send_enabled=true, deadline_hours=3, quiet_hours_start=22, quiet_hours_end=8, frequency_preset=balanced (closes REQ-051, REQ-052, REQ-053)."
    passed: true
    evidence: |
      Prisma Setting model has all five defaults set (services/api/prisma/schema.prisma).
      setting-defaults.int-spec.ts asserts every default on a fresh `{ projectId }` insert.
      Tests pass when run against local Postgres; auto-skip otherwise.

  - criterion: "deadline_hours configurable to {1, 2, 3, 4, 8, 24}."
    passed: true
    evidence: |
      `DeadlineHoursSchema` (packages/shared/src/types/draft.ts) — Zod refine to {1,2,3,4,8,24}.
      Frontend postpone Dialog (queue.tsx) renders <select> with the six options.
      e2e test in drafts.e2e-spec.ts validates rejection of disallowed values.

  - criterion: "drafts-deadline cron runs every minute and transitions pending → auto_sent at deadline; expired on autopilot OFF discarded."
    passed: true
    evidence: |
      DraftsDeadlineScheduler registers repeatable BullMQ job ('* * * * *', tz UTC,
      jobId 'drafts-deadline-tick'). DraftsDeadlineProcessor:
      - autopilot OFF → updateMany pending → expired (no send).
      - autopilot ON → top-N raw-SQL select by engagement_score DESC, status flip to auto_sent.
      drafts-deadline.processor.spec.ts covers both branches.

  - criterion: "Quiet hours gate combines project Setting.quiet_hours_* AND per-user night hours."
    passed: true
    evidence: |
      combineQuietHours (services/api/src/modules/drafts/quiet-hours.combiner.ts):
      iterates pushOutOfQuietHours up to MAX_ITERATIONS=3 across project + user windows.
      Falls back to project-only when userTz is null. Used by both the deadline processor
      and DraftActionsService.postpone.

  - criterion: "Global throttle: 20 drafts/hour per project, top-N by engagement_score desc."
    passed: true
    evidence: |
      DraftsDeadlineProcessor uses `WHERE sent_at >= now() - INTERVAL '1 hour'` count
      to compute budget = 20 - count. Raw SQL via $queryRaw selects top-N (LIMIT budget)
      ordered by trackedUser.engagement_score DESC, deadline_at ASC. concurrency:1 on
      processor prevents intra-worker races.

  - criterion: "Queue UI: live countdown, 8 status chips, 4 actions."
    passed: true
    evidence: |
      apps/web/src/routes/projects/queue.tsx:
      - 10s polling fetch for status='pending' drafts.
      - Countdown component (1-second tick via setInterval, Luxon Duration formatting).
      - statusBadgeClass renders distinct color per DraftStatus (8 cases).
      - DropdownMenu wraps 4 actions: Approve / Edit (Dialog) / Postpone (Dialog with
        hours selector) / Skip (confirm Dialog). All call drafts-client API methods.
      - aria-label on action buttons; aria-live='polite' on countdown.
      Tests in queue.test.tsx (9 cases) cover all interactions.

  - criterion: "Postpone extends deadline_at; skip → status=skipped never sends; edit persists edited_at + audit."
    passed: true
    evidence: |
      DraftActionsService:
      - postpone(): newDeadline via combineQuietHours; sets postponedAt + status=postponed.
      - skip(): sets skippedAt + status=skipped; sentAt explicitly never set.
      - edit(): prisma.$transaction atomically updates Draft (editedAt, status=edited)
        and creates DraftEditAudit row with computed before/after diff (jsonb).
      drafts.e2e-spec.ts covers each transition; postponed deadline > original asserted.

rule_results:
  - rule: "Global throttle: max 20 drafts/hour per project; prioritise by engagement score."
    enforced: true
    evidence: "DraftsDeadlineProcessor: WHERE sent_at >= now() - INTERVAL '1 hour' count; raw SQL ORDER BY engagement_score DESC LIMIT budget."
    method: app_layer_scheduler

  - rule: "Autopilot default ON. Deadline default 3h, configurable {1,2,3,4,8,24}h."
    enforced: true
    evidence: "Prisma Setting model defaults + DeadlineHoursSchema Zod refinement."
    method: default_in_setting_creation

  - rule: "Quiet hours default 22:00–08:00 in client timezone; no sends inside window."
    enforced: true
    evidence: "Setting defaults (22, 8); DraftsDeadlineProcessor applies combineQuietHours gate before auto_sent transition."
    method: app_layer_service

  - rule: "Send-time logic must also respect each user's own timezone (per-user night hours)."
    enforced: true
    evidence: "combineQuietHours accepts userTz; processor fetches TrackedUser.timezone via raw-SQL JOIN."
    method: app_layer_service

  - rule: "Luxon only; never new Date(string) for scheduled send times."
    enforced: true
    evidence: "Processor uses DateTime.utc() + ClockService; service layer uses DateTime; queue.tsx uses DateTime.fromISO. No new Date(string) usage in feature 07 source."
    method: lint_rule
```

## Test evidence

- `pnpm --filter @ai-revenue-manager/api lint` → exit 0
- `pnpm --filter @ai-revenue-manager/api check-types` → exit 0
- `pnpm --filter @ai-revenue-manager/web lint` → exit 0
- `pnpm --filter @ai-revenue-manager/web check-types` → exit 0
- `pnpm --filter @ai-revenue-manager/api test` → 396 passed / 396 total across 52 suites
- `pnpm --filter @ai-revenue-manager/web test` → 66 passed / 66 total
- Phase 4 hook gate: `git commit --amend` with hooks enabled — exit 0 after subject-case fix

## Files verified

40 files (`git diff --name-only 1b377e6..HEAD`). All referenced files exist and are non-empty.

## Outstanding caveats (not failing)

- `draft-queue-success-criteria.int-spec.ts` (20 tests) auto-skips when `DATABASE_URL` is absent — covered as a deferred-to-CI signal.
- DraftsDeadlineProcessor flips status `pending → auto_sent` but does NOT dispatch SMTP. Feature 08 (email-sending-and-hallucination-log) owns the actual send. Documented in `services/api/src/modules/drafts/CLAUDE.md`.
- Per-user TZ falls back to project-only quiet hours when `TrackedUser.timezone` is null. GeoIP backfill is a later release.
- `window.alert` used as v0 error UI on the queue route; toast system to come in feature 10.
