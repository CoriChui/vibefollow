# Dormant Never-Activated Signup Re-engagement — Design

**Date:** 2026-06-17
**Status:** Design — approved verbally, pending written review
**Branch:** `feat/dormant-signup-winback`

## Problem

Vibefollow never follows up users who signed up but never activated and then went quiet. Confirmed in production: the **VIbeSeo** project has 272 users whose only event is `user_signed_up` (plus a handful of billing events) — none reach `activated`, so none are ever re-engaged.

Root cause: re-engagement runs through lifecycle **stages**, and the daily lifecycle sweeper (`lifecycle-sweeper.processor.ts`, `at-risk-sweep`, 3am UTC) only promotes `lifecycle_stage IN ('activated','converted')` → `at_risk`. The `at_risk_winback` rule only matches `lifecycle_stage = 'at_risk'`. A user who signs up and never activates is moved `signed_up → onboarding` on their first event (`lifecycle.service.ts:140`) and then sits in `onboarding` (or `signed_up` for `/v1/users` upserts with no event) forever. The onboarding nudges (`welcome`, `onboarding_stall`, `activation_nudge`) fire once early (sequences run to ~day 6–10) and then nothing — there is no path that re-engages a long-dormant never-activated user.

## Goal

Close the gap with a minimal, targeted extension of the existing sweeper + `at_risk_winback` rule (no new rule, no new email template): sweep long-dormant `signed_up`/`onboarding` users into `at_risk` so the existing winback follows them up, with guards so it neither stacks on the onboarding flow nor pings dead signups forever.

## Non-goals

- No new trigger rule and no new email copy/template — reuse `at_risk_winback` (its generation already grounds copy in user state: days-since-signup, zero key actions done).
- No change to `trial` handling (trial users have their own `trial_expiring`/`trial_urgency` flow — out of scope).
- No change to event ingestion or the per-event lifecycle recompute.
- No UI surface — this is a backend behavior fix.

## Design

### 1. Sweeper extension — new dormant-signup promotion

Add one `UPDATE` to `LifecycleSweeperProcessor.process` (the `at-risk-sweep` job), alongside the existing `activated/converted → at_risk` and `cancelled → churned` blocks:

Promote a tracked user `signed_up`/`onboarding` → `at_risk` when **all** hold:
- `lifecycle_stage IN ('signed_up','onboarding')`
- `manually_disabled = false`, `suppress_triggers_until IS NULL`, `negatively_replied_at IS NULL` (same suppression guards the existing winback rule uses)
- `COALESCE(last_event_at, created_at) < now() − INTERVAL 'DORMANT_SIGNUP_INACTIVE_DAYS days'` — dormant ≥ 7 days. `COALESCE` covers `/v1/users` upserts that never emitted an event (`last_event_at IS NULL`).
- **Overlap guard:** the user has NO draft with `trigger_rule IN ('welcome','onboarding_stall','activation_nudge')` created in the last 7 days. This ensures we only sweep users the onboarding flow has genuinely finished with, so a winback never stacks on an in-flight onboarding nudge sequence (those run follow-ups out to ~day 6–10).

**`stage_entered_at` for these rows is set to `COALESCE(last_event_at, created_at)`** (the user's *actual* last-activity moment, ≥7 days in the past) — NOT `now()`. Rationale: the existing `at_risk_winback` gate is `stageEnteredAt <= now() − minDaysInactive`, where `minDaysInactive` defaults to **3** (the dwell-in-stage grace period; the `14` elsewhere is the *cooldown between attempts*, a different knob). If we set `stage_entered_at = now()` like the activated path, the winback would wait another 3 days (~day 10). Anchoring `stage_entered_at` on real last-activity (≥7d ago) satisfies the dwell gate immediately, so the winback fires on the **next trigger tick after the nightly sweep** (≈ day 7, matching intent). This is also semantically honest (the user *did* effectively enter at-risk when they went silent) and automatically respects any per-project `minDaysInactive` up to the 7-day threshold — no fixed dwell constant assumed. (The `activated/converted → at_risk` block keeps `stage_entered_at = now()` — unchanged.)

Single SQL `UPDATE`, no N+1, mirroring the existing blocks. Returns an affected-count added to the sweep's log + return object (`dormantSignupAffected`).

### 2. Attempt cap on `at_risk_winback`

Cap winback attempts at `AT_RISK_WINBACK_MAX_ATTEMPTS = 3` **per at-risk spell**. In `re-engagement.rule.ts` (`reEngagementRule`), after the current stage + cooldown filters, exclude users who already have **≥ 3** `at_risk_winback` drafts created **since their current `stage_entered_at`** (counting within the spell, so it resets naturally if a user re-activates and later re-enters `at_risk`).

Implementation: the matcher fetches candidate user ids (stage=`at_risk`, suppression clear, cooldown clear) as today, then a `draft.groupBy({ by: ['trackedUserId'], where: { triggerRule: 'at_risk_winback', createdAt: { gte: <each user's stageEnteredAt> } }, _count })` — or, simpler and single-query-friendly, select candidates with their `stageEnteredAt` and filter in code by a per-user count query. Either way, users at the cap are dropped from the match set.

**Scope note (confirmed with the user):** this cap applies to the `at_risk_winback` rule globally — i.e. it also bounds the existing `activated → at_risk` winback path, which currently re-fires every `cooldownDays` indefinitely. This is an intentional, strict improvement (no more pinging a lapsed user forever); it changes that path's behavior from "unbounded" to "≤3 per spell."

### 3. Configuration

In `lifecycle.constants.ts`:
- `DORMANT_SIGNUP_INACTIVE_DAYS = 7`
- `AT_RISK_WINBACK_MAX_ATTEMPTS = 3`

(`AT_RISK_INACTIVE_DAYS = 3` and `CHURN_AFTER_CANCEL_DAYS = 30` are unchanged.)

## Data flow

```
daily at-risk-sweep (3am UTC)
  ├─ activated/converted, inactive ≥3d        → at_risk (stage_entered_at = now)           [existing]
  ├─ cancelled, ≥30d since cancel             → churned (stage_entered_at = now)           [existing]
  └─ signed_up/onboarding, dormant ≥7d,       → at_risk (stage_entered_at = last activity) [NEW]
     no onboarding nudge in last 7d
        │
        ▼ next hourly trigger tick
   at_risk_winback rule matches at_risk users (cooldown clear AND < 3 winbacks this spell)
        │
        ▼
   draft generated (existing cohort/draft generation, copy grounded in "signed up, never activated")
```

## Edge cases / correctness

- **No-event upserts:** `last_event_at IS NULL` → `COALESCE(..., created_at)` anchors dormancy on account creation, so `/v1/users`-only users are covered.
- **Re-activation:** if a swept user later sends events, the per-event lifecycle recompute advances them out of `at_risk` (monotonic transitions: `onboarding → activated`, etc.), and the spell-scoped cap resets on the next `at_risk` entry.
- **Terminal stages** (`unsubscribed`, `churned`) are never swept (not in the `IN` set).
- **Idempotency:** the sweep is a set-based `UPDATE` on stage; a user already `at_risk` is not re-swept. The overlap guard + cap prevent repeat/over-emailing.
- **Quiet hours / DKIM / throttle / autopilot gating** are all downstream of draft generation and unchanged — this design only changes which users become winback-eligible.
- **Per-project dwell:** because `stage_entered_at` is anchored on real last-activity (not a fixed backdate), the winback fires once total dormancy ≥ the project's `at_risk_winback` `minDaysInactive` (default 3). For any project whose `minDaysInactive ≤ 7`, that means the next tick after the sweep (≈ day 7); a project that raised `minDaysInactive` above 7 would simply wait until its configured dwell — correct, no special-casing needed.

## Testing

- **Sweeper unit** (`lifecycle-sweeper.processor.spec.ts`): a `signed_up` user dormant ≥7d is promoted to `at_risk` with backdated `stage_entered_at`; an `onboarding` user dormant ≥7d is promoted; a user active within 7d is NOT; a user with a `welcome`/`onboarding_stall`/`activation_nudge` draft in the last 7d is NOT (overlap guard); a `manually_disabled`/`negatively_replied`/`suppressed` user is NOT; the existing `activated→at_risk` and `cancelled→churned` blocks are unaffected; `last_event_at IS NULL` user is anchored on `created_at`.
- **Cap unit** (`re-engagement.rule.spec.ts`): a user with 3 prior `at_risk_winback` drafts since `stage_entered_at` is excluded; with 2 is included; drafts before the current `stage_entered_at` don't count (spell-scoped).
- All api tests run `TZ=UTC`.

## Rollout note

After deploy, the first nightly sweep will promote the existing backlog (e.g. vibeseo's ~272 dormant signups) into `at_risk`; the next trigger tick begins generating winback drafts, subject to the project's autopilot/DKIM/quiet-hours/throttle gates and the 20/h/project cap. Founders can also voice-campaign the backlog immediately without waiting for the sweep.
