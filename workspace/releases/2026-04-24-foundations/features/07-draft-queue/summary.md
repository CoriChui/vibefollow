# Summary — feature 07-draft-queue

**Title:** Draft Queue (3h deadline, quiet hours, 20/h throttle, founder actions)
**Release:** 2026-04-24-foundations
**Started:** 2026-04-28T09:09:05Z
**Completed:** 2026-04-28T11:54:11Z
**Worktree branch:** `feature/07-draft-queue`
**branch_point:** `1b377e69c063e6fe4032e76be14919d9f35b3125`

## Goal

Ship the autopilot runtime: extended `Setting` (autopilot toggle, quiet-hours, frequency preset, from/reply addresses, SMTP-encrypted blob shape — encryption logic is feature 08), the `drafts-deadline` BullMQ minute-tick cron flipping `pending → auto_sent` at deadline (or `expired` when autopilot is OFF), Luxon-based combined project + per-user quiet-hours gate, 20-drafts/hour throttle ordered by engagement_score desc, and the four founder actions (approve / edit / postpone / skip) with audit trail. Frontend: bootstrapped shadcn-ui v2 components and shipped a queue route with live HH:MM:SS countdown, status chips, and action dialogs.

## Success criteria — all passed

| # | Criterion | Status |
|---|---|---|
| 1 | Setting defaults (autopilot ON, 3h, 22-8, balanced) (REQ-051/REQ-052/REQ-053) | passed |
| 2 | deadline_hours configurable to {1,2,3,4,8,24} | passed |
| 3 | drafts-deadline cron transitions pending→auto_sent; expired when autopilot OFF | passed |
| 4 | Combined project + per-user quiet-hours gate (REQ-053 + REQ-102) | passed |
| 5 | Global throttle: 20/h, top-N by engagement_score desc (REQ-055) | passed |
| 6 | Queue UI: countdown, 8 status chips, 4 actions (REQ-050, REQ-054) | passed |
| 7 | Postpone extends deadline; skip never sends; edit persists audit | passed |

## Business rules — all enforced

- 20/h throttle — `app_layer_scheduler` (DraftsDeadlineProcessor)
- Autopilot default ON, deadline default 3h, {1,2,3,4,8,24}h — `default_in_setting_creation` + `DeadlineHoursSchema`
- Quiet hours 22-08 — `app_layer_service` (Setting defaults + processor gate)
- Per-user night hours respected — `app_layer_service` (combineQuietHours)
- Luxon-only (no `new Date(string)`) — `lint_rule`

## Tasks completed (5/5)

| # | Task | Worktree commit |
|---|---|---|
| 1 | setting-extend-schema-and-shared-types | `ebffd43` |
| 2 | drafts-module-deadline-cron-and-throttle | `31ed3da` |
| 3 | drafts-controller-founder-actions | `ab2fa27` |
| 4 | web-shadcn-bootstrap-and-queue-ui | `64a8af6` |
| 5 | success-criteria-coverage-int-spec | `c8a6cb5` (post-Phase-4 amend) |

## Files changed

40 files (`git diff --name-only branch_point..HEAD`). Major additions:

- **Prisma**: Setting extended (`autoSendEnabled`, `fromAddress`, `replyTo`, `smtpCredentialsEncrypted`, `deadlineHours` default flipped 24→3); Draft extended (`editedAt`, `postponedAt`, `skippedAt`); new `DraftEditAudit` model. Migrations `0008_extend_setting_for_draft_queue` + `0009_draft_audit_columns_and_edit_audit`.
- **Shared package**: `DeadlineHoursSchema` (Zod refine to {1,2,3,4,8,24}) + `DeadlineHours` type.
- **api/drafts module**: 16 source/spec files implementing scheduler, processor, evaluator-style services, gates, controllers, DTOs, audit, e2e.
- **api/common/clock**: `ClockService` for deterministic time injection in tests.
- **api/common/int-spec**: `draft-queue-success-criteria.int-spec.ts` — 7 describe blocks (one per SC), gracefully skips without local DB.
- **App wiring**: `DraftsModule` imported into `app.module.ts` after `AiEngineModule`.
- **Frontend**: 8 hand-copied shadcn components (button/badge/card/dialog/dropdown-menu/input/textarea/label) + Radix deps. `drafts-client.ts`, `queue.tsx` route with countdown + actions, `app.tsx` wired.

## Verification

- `pnpm --filter @ai-revenue-manager/api lint` → exit 0
- `pnpm --filter @ai-revenue-manager/api check-types` → exit 0
- `pnpm --filter @ai-revenue-manager/web lint` → exit 0
- `pnpm --filter @ai-revenue-manager/web check-types` → exit 0
- `pnpm --filter @ai-revenue-manager/api test` → 396 / 396 across 52 suites
- `pnpm --filter @ai-revenue-manager/web test` → 66 / 66
- Phase 4 hook gate: passed via amended commit (initial subject-case rejection fixed; lint and check-types green throughout)

## Decisions / v0 stand-ins

- **Pause via `Project.status`** (decided in feature 06) — feature 07 honors it; no Setting.is_paused.
- **Send seam:** processor only flips status; **feature 08 owns SMTP dispatch** by reading `auto_sent` rows. Until 08 ships, drafts visibly transition status but no email goes out. Documented in DraftsModule CLAUDE.md.
- **`DraftStatus.expired`** path uses `updatedAt` for audit (no dedicated `expiredAt` field added; deferred).
- **Per-user TZ** (`TrackedUser.timezone`) is nullable; combineQuietHours falls back to project-only when null. GeoIP backfill is a later release.
- **shadcn components hand-copied** from v2 New York preset (no CLI). Pinned with "do not edit, mirror upstream" comment block. Radix UI primitive packages added to apps/web deps.
- **Two controllers** chosen for clean URL hierarchy: `DraftsListController @Controller('projects/:projectId/drafts')` for the GET, `DraftsController @Controller('drafts')` for action endpoints. Avoids cross-module coupling with ProjectsModule.
- **Raw SQL** (`prisma.$queryRaw`) for the throttled draft selection — Prisma's relation include + manual sort cannot combine with LIMIT while preserving JOIN ordering. Documented inline.
- **Commitlint subject-case fix** during Phase 4: original task-5 subject contained `SC1-SC7` and `ClockService` (uppercase); amended to `add SC1-SC7 int-spec and clockservice for time injection` (lowercase) per project's commitlint config.
- **`window.alert` for v0 error UI** in queue.tsx — proper toast system deferred to feature 10.
- **`auto_send_enabled` recovery**: feature 06 declared it in the Prisma model but didn't land it in migration 0007. Task 1 here added it via migration 0008 (idempotent `IF NOT EXISTS`).

## Downstream

- Feature 08 (email-sending-and-hallucination-log) reads `Draft.status='auto_sent'` rows and dispatches via SMTP, also writing `EmailSendLog` (the hallucination-log record). The SMTP encryption envelope (Setting.smtp_credentials_encrypted) is populated and consumed there.
- Feature 11 (full settings form / dashboard expansion) wires the `deadline_hours` selector and the Setting form. The API is already in place via task 3 endpoints.
- Feature 10 (reply-handling) replaces the trait-based negative-reply / asked-for-human stand-ins with reads from the Reply table.
- Feature 11 / dashboard work will replace `window.alert` with a proper toast system.
