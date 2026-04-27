# Summary — Feature 04: Lifecycle State Machine, Key Actions & Engagement Scoring

**Completed:** 2026-04-27
**Merged into main:** `87fafb7`
**Branch point:** `1dadbab`
**Worktree commits:** 5 task commits (final task amended in-place during hook gate)

## Goal

Turn the raw TrackedUser + Event stream from feature 03 into a decision-grade profile. Own KeyAction
config (per-project activation criteria), recompute lifecycle_stage on every event ingest, and
sweep previously-active users to at_risk after 3+ days of inactivity.

## Tasks

| # | Task | SHA | Notes |
|---|------|-----|-------|
| 1 | `prisma-key-action-and-migration` | `0f92622` | KeyAction model + migration 0005; int-spec |
| 2 | `key-actions-crud-module` | `a32e166` | CRUD under `/api/projects/:projectId/key-actions`; @nestjs/mapped-types added |
| 3 | `lifecycle-service-recompute` | `7e98766` | LifecycleService + state machine + IngestProcessor hook + `LIFECYCLE_ACTIVATION_THRESHOLD` env var |
| 4 | `lifecycle-at-risk-sweeper-cron` | `157a5dc` | Lifecycle BullMQ queue + sweeper processor + scheduler |
| 5 | `tracked-user-profile-endpoint` | `02c4be0` | `GET /api/projects/:projectId/tracked-users/:id/profile`; final commit also satisfies hook gate (amended in place) |

## Hook gate

Pre-commit failed once with **19 errors** (14 prettier auto-fixable, 5 manual: 3 unsafe-assignment
on Jest matchers + 2 require-await on mock functions). Manual fixes applied without disabling any
rules. Commitlint then flagged a >100-char line in the body — re-amended with shorter lines.
Final passing SHA: `02c4be0`.

## Verification

`verification.md`: **passed: true** for all 4 success criteria + 2 business rules.
- Lifecycle: 16 unit tests
- Sweeper + scheduler: 5 unit tests
- KeyActions service: 11 unit tests
- TrackedUsers controller: unit tests
- E2E specs (key-actions, tracked-users) require Redis/BullMQ in CI

## Architectural decisions

- **Lifecycle recompute INLINE in event-create $transaction** — atomic with event row insert; no debouncing for MVP.
- **Activation counting all-time** (since `user.createdAt`); **engagement score rolling 30 days** (`min(events_30d, 100) + Σ KeyAction.weight × matching events`, capped at 1000).
- **Forward-monotonic state machine** with one reverse edge: `at_risk → activated` on next event. Terminal states (`unsubscribed`, `churned`) NEVER mutated.
- **Conversion via `KeyAction.isConversion: boolean`** column.
- **At-risk sweeper uses BullMQ repeat job** (not @nestjs/schedule) — already wired in feature 01. Single `prisma.$executeRaw` UPDATE, no N+1. Stable jobId for idempotent registration.
- **Cross-tenant guards**: `projectsService.getOwned(founder.id, projectId)` for cross-founder 404; `findFirst({id, projectId})` for cross-project 404 (no info leak).

## Risks (deferred)

- BullMQ repeat semantics if Redis is wiped → could skip a night or double-fire (mitigation: stable jobId + idempotent SQL).
- Inline recompute adds slight ingest p99 latency (acceptable: O(1) per user).
- If a project never configures KeyActions, no user can ever activate (founder onboarding seeds defaults — feature 10).
- Sweeper writes only `lifecycle_stage`; engagement score stays stale until next event.

## Follow-ups (NOT in this feature)

- Trigger-rule engine that reads from this profile → feature 06.
- Draft queue prioritization by engagement_score → feature 07.
- Founder dashboard for KeyAction config UI → feature 10.
- Auto-promote to `churned` after >30 days inactivity (current sweeper only handles at_risk).
- Sliding-window engagement score recompute on the cron path.
