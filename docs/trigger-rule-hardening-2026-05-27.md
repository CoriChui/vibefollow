# Trigger-rule + lifecycle hardening

**Date:** 2026-05-27
**Owner:** kaonstudio
**Status:** in progress
**Trigger:** independent re-verification by 4 subagents after commit `cbcc9d2`. Identified P2/P3 items that affect engine behaviour even if low-impact today.

## Why

The previous fix pass (`cbcc9d2`) closed three P0s and several P1s in the trigger-rule + lifecycle pipeline. The re-audit caught one missed P0 (sweeper not writing `stage_entered_at`, fixed in `2ab02c2`) plus a list of P2/P3 items the founder asked to also ship because they "could even slightly affect core logic."

## Scope of this PR

Six fixes that each materially change matching, scoring, or founder-visible state. Everything else (doc-only nits, test-fixture gaps) is deferred.

### 1. Decouple cooldown from matching window across 6 rules

**Why:** six rules use the same number for "qualification window" and "cooldown between consecutive drafts." A user who crosses the threshold, gets a draft, then qualifies again one tick later re-fires. Production impact today is small (one `at_risk` user globally) but the anti-pattern is fleet-wide.

Affected rules + new defaults:

| Rule | Matching window | New cooldown (default) |
|---|---|---|
| `onboarding_stall` | `minStallHours` (48h) | `cooldownHours: 96` |
| `activation_nudge` | `inactiveDays` (3d) | `cooldownDays: 7` |
| `conversion_push` | `trialDayMax - trialDayMin + 1` (6d) | `cooldownDays: 7` |
| `trial_expiring` | `urgencyWindowHours` (48h) | `cooldownHours: 96` |
| `at_risk_winback` | `minDaysInactive` (3d) | `cooldownDays: 14` |
| `churned_reactivation` | `minDaysSinceCancel` (7d) | `cooldownDays: 30` |

Mirror the existing `payment_failed` shape (which already has independent `eventWindowHours` + `cooldownHours`).

### 2. Add `negativelyRepliedAt: null` to all standard matchers

**Why:** `compile-predicate.ts` injects `negativelyRepliedAt: null` for custom-segment cohorts but the 10 standard matchers omit it. The downstream `doNotSendGate` catches it before send, so no incorrect emails — but every matcher evaluation considers users it'll later reject, wasting cron compute. Make matchers internally consistent and the gate becomes a true backstop instead of the primary defence.

Touches all 10 rule files.

### 3. `welcome` rule: absolute cooldown, decoupled from `withinHours`

**Why:** today the dedup window is `withinHours * 2`. Founders raising `withinHours` to 48 then lowering it back creates a brief eligibility window where a user welcomed 25h ago can re-fire. Fix: introduce `cooldownDays` predicate (default 30), unrelated to the matching window.

### 4. `LifecycleService.buildProfile` — drop the `occurredAt >= createdAt` filter

**Why:** the same bug `recomputeForUser` was patched to avoid. `buildProfile` is the read path behind `GET /profile`. Backfilled users see incorrect `keyActionsDone` on the founder-facing endpoint vs what the engine actually uses for stage decisions. Two paths must agree.

### 5. Tier-1 conversion does NOT fire on downgrades

**Why:** `lifecycle.service.ts:235-237` promotes any `subscription_changed` event to `converted`. A user downgrading from yearly to monthly, or paid to free, gets marked converted — which propagates into benchmarks and `plan_limit_upsell` predicates. Fix: only promote if `properties.to` reflects a higher/equal tier than `properties.from`, OR if no prior conversion is recorded (first conversion). Downgrades preserve current stage.

### 6. `conversion_push` UTC contract lock

**Why:** `Math.floor(diff.days) + 1` for trial-day computation is UTC-safe today but trivially DST-fragile if a TZ-aware `DateTime` ever leaks in. Add a comment + cast that locks the UTC assumption so a future refactor doesn't introduce drift silently.

## Migration / schema

None. All changes are application-level. Predicate-types changes are additive (new optional fields with safe defaults).

## Backward compat

Existing `TriggerRuleConfig` rows have predicate JSON without the new `cooldownHours` / `cooldownDays` fields. Rules read these via `predicate.cooldownX ?? DEFAULT`. Existing projects pick up the new defaults automatically on next cron tick.

The seeded `defaultPredicateFor()` function shipped with predicate-types.ts gets updated to include the new fields, so newly-created projects already have them.

## Test plan

Per-rule:
- New unit test asserting the cooldown filter uses `cooldownHours/Days`, not the matching window.
- Regression test pinning the new default values.

Lifecycle:
- `buildProfile` returns the same `keyActionsDone` count for a backfilled user as `recomputeForUser` does (matching contracts).
- Subscription downgrade event does NOT promote stage.

## Risks

1. **Cooldowns extend the "no second draft" window.** A founder who currently expects to re-engage an at_risk user after 3 days will now have to wait 14. This is a behavioural change visible in the queue. Mitigation: defaults are conservative (Postmark-aligned), documented in the rule docstrings.

2. **Downgrade-aware conversion logic** depends on Postmark-shaped `properties.from` / `properties.to` event payloads. If the SDK doesn't emit those fields, we fall back to the existing "any subscription_changed → conversion" behaviour. No regression.

3. **`buildProfile` change is read-only** — only affects what the founder sees on `GET /profile`. No engine-state impact.
