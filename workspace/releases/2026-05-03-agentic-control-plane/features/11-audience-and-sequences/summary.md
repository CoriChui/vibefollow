# Summary — Feature 11: audience-and-sequences

## Goal

Saved-segment Audiences (DSL-backed, 15-min cached count) + multi-step Sequences with one-active-per-user-per-project enforcement and 5-min Sequence-Tick cron routing through DraftOrchestrator.

## Tasks completed

1. `schema-runtime-extensions@4b29d36` — SequenceEnrollment.projectId NOT NULL + FK; partial unique one_active_enrollment_per_user_per_project; sweeper + cron composite indexes; schema-header doc updated.
2. `audiences-module@bf55dbb` — AudiencesService (CRUD + recompute + liveCount + applyAudienceToWhere); AudienceRecountProcessor + Scheduler (every 15 min); REST controller; reuse feature 09 DSL compiler; 21 tests.
3. `sequences-module@aa66819` — SequencesService (CRUD + activate/pause/resume); SequenceEnrollmentService (enroll + reEnroll + bulk pause/resume); SequenceTickProcessor (5-min cron, top-20 by engagementScore, DraftOrchestrator routing, exit-on-reply); 33 tests.
4. `chat-tools-7@9271dd3` — 7 chat tools (af_save_audience, af_list_audiences, af_pause_audience, af_create_sequence, af_enroll_user_in_sequence, af_pause_sequence, af_resume_sequence); tool count 24 → 31; TriggerEvaluator audienceId composition; 359 tests across 43 suites.
5. `web-audience-chips-and-sequences-route@fb00aec` — AudienceChip + SequenceStepList components; /users audience chips + audienceId filter; new /sequences route with table + side panel + pause/resume confirm + 3-step wizard + 30s polling; 23 tests.

## Success criteria results

All 8 success criteria + 3 business rules pass (see `verification.md`).

## Pipeline metrics

- **Files changed:** ~70 across the feature branch
- **Lines added:** ~6,700
- **Tests:** 21 audiences + 33 sequences + ~150 chat-tool-related + 23 web = **~436 new tests**, all green
- **Tool count:** 24 → 31
- **Migrations:** 1 (`20260505000000_audiences_and_sequences_runtime`)
- **No new top-level deps**

## Notable decisions

- **DSL compiler reuse from feature 09** — Audience.predicateJson uses the same Zod schema + compiler. trigger-rules barrel re-exports `compilePredicate`, `NeedsIndexWarning`, `PredicateDsl`.
- **Partial unique enforces BR-1 at the DB level** — `WHERE exited_at IS NULL` is the active marker; race protection via P2002 in addition to app-layer SELECT.
- **Sequence-Tick is a dedicated 5-min cron**, not coupled to the hourly trigger-rules cadence — finer-grained timing for sub-hour delays.
- **All sequence sends route through DraftOrchestrator.run** — inheriting the 20/hr throttle, quiet hours, DNS gate, and suppression. Never a private send path.
- **liveCount bypasses cachedCount for bulk ops (BR-3)** — pause-audience uses liveCount before applying the 1000-user cap.
- **cohort_too_large guards** — af_save_audience >5000, af_pause_audience >1000.
- **EvaluatorSurvivor.templateId binding** from feature 09 task 3 forwarded by the sequence runner: each step's templateId reaches DraftOrchestrator.run.
- **One module shipping pattern** — Audiences before Sequences so the latter can reference Audience.audienceId during enrollment.

## Migrations to apply

After merging:
```bash
pnpm --filter ./services/api prisma migrate deploy
```

The migration is purely additive; no data backfill required beyond the in-migration projectId backfill from `sequences`.
