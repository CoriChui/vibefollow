# Deliverability — Tier 1

**Date:** 2026-05-27
**Owner:** kaonstudio
**Status:** in progress

## Why

A production audit of VibeSEO (270 signups → 199 auto_sent, 7 bounces ≈ 4.7%) surfaced three structural deliverability gaps:

1. **All lifecycle emails go through Postmark's `outbound` (transactional) stream.** Welcome, onboarding_stall, churn_signal, re_engagement — every trigger uses `MessageStream='outbound'`. Marketing-class traffic pollutes the transactional reputation pool. One angry recipient on a nurture email can degrade inbox placement of critical dunning emails.

2. **Throttle is a flat `HOURLY_SEND_BUDGET = 20` regardless of plan or domain age.** A brand-new domain on day 1 sends at the same rate as a 6-month-aged Scale customer. Postmark's published warmup curve says day 1 should be ≤50/day per provider; we'd cheerfully blast 480/day from an un-warmed sender.

3. **No feedback loop on bounce/complaint rates.** Postmark's account-suspension thresholds are bounce > 10% and complaint > 0.1%. We don't auto-throttle as we approach those — VibeSEO at 4.7% bounce sits in the warning zone with no automatic protection.

This document defines the Tier 1 fix.

## Decisions

| | Pick | Rationale |
|---|---|---|
| Broadcast stream provisioning | One shared `broadcast` stream per Postmark server | Per-project broadcast streams add ops cost without reputation benefit at our volume. Revisit at 300k+/mo per customer. |
| Stream selection criterion | `trigger_rule` slug | Each trigger declares its kind once; sender reads it. Avoids per-call decisions in business logic. |
| Stream name | `broadcast` (Postmark default) | Matches Postmark UI defaults; no mapping confusion. |
| Warmup curve | Postmark's published table (3 weeks → mature) | Industry-standard; deviating earns no headroom. |
| Warmup anchor | `Domain.dkim_verified_at` | The moment we trust the domain. Matches when ISPs start scoring inbox placement. |
| Bounce throttle threshold | 5% (halve) / 8% (pause) | Postmark account review starts at 10%; 5% gives 2 cycles of warning before the wall. |
| Complaint throttle threshold | 0.05% (halve) / 0.1% (pause) | Postmark spam threshold is 0.1%; we shadow it at half so the cron self-corrects before account review. |
| Window | trailing 24h | Long enough to be statistically meaningful, short enough to recover same-day. |
| Plan-tiered base budget | Trial 20 / Startup 50 / Growing 200 / Scale 500 / Enterprise 2000 (per hour, per project) | Trial = current safe floor. Each step ≈4× the previous, matches the user-cap ratios. |

## Trigger → stream map

```
broadcast (lifecycle / marketing):
  welcome
  onboarding_stall
  churn_signal
  re_engagement
  inactivity
  dormant_user
  voice_campaign
  trial_expiring
  feature_announcement

outbound (transactional / time-critical):
  payment_failed         // dunning — recipient is expecting / needs to act
  account_verification   // currently sent via separate ack mailer; included for completeness
  password_reset         // same
```

Unknown / new triggers default to `broadcast` (the safer reputation pool — a misclassified transactional draft is annoying; a misclassified marketing draft on the transactional stream is a real reputation hit).

## Postmark warmup curve

```
days  1-2:    50 emails/day total
days  3-4:   200
days  5-7:   400
days  8-10:  600
days 11-14: 1500
days 15-17: 3000
days 18-21: 5000
day  22+:   plan ceiling
```

Source: https://postmarkapp.com/guides/how-to-warm-up-a-domain (per-major-provider; we apply per-project as a conservative ceiling).

Converted to hourly (assuming 12 active hours/day, post-quiet-hours):
```
days  1-2:    4/h
days  3-4:   17/h
days  5-7:   33/h
days  8-10:  50/h
days 11-14: 125/h
days 15-17: 250/h
days 18-21: 416/h
day  22+:   plan ceiling
```

## Budget composition

```
base       = PLAN_BUDGET[project.plan]
warmup     = WARMUP_CURVE[days_since_dkim_verified]
multiplier = bounce_complaint_multiplier(last_24h)
budget     = min(base, warmup) × multiplier
```

Where `bounce_complaint_multiplier` is:
- 1.0 (default — healthy)
- 0.5 (bounce > 5% OR complaint > 0.05%)
- 0.0 (bounce > 8% OR complaint > 0.1%; also flips `Settings.autoSendEnabled = false` and emits a banner)

## Schema changes

None required for the throttle. `Domain.dkim_verified_at` is already a column. `Project.plan` shipped with the pricing-phase-1 migration. `email_send_logs.bounced_at` + `complained_at` are already wired by the Postmark webhook handler.

One small addition for the founder-facing pause notification: a new `InsightKind` enum value `bounce_throttle_pause` for the existing Insights surface — no migration, just an enum extension.

## Implementation

### 1.1 Broadcast stream routing

`services/api/src/modules/email-sending/postmark-email-sender.ts`:
- Take `triggerRule` from the existing `msg.metadata.triggerRule` (orchestrator already passes this).
- Map via a constant `LIFECYCLE_TRIGGERS` set.
- Read `POSTMARK_BROADCAST_STREAM` env (default `broadcast`).
- Pass into `postmarkApi.sendEmail({ messageStream })`.

`packages/shared/src/schemas/env.ts`: add `POSTMARK_BROADCAST_STREAM` (string, default `'broadcast'`).

`scripts/generate-env-example.ts`: mirror.

`SendOrchestrator`: pass `draft.triggerRule` into `msg.metadata`.

Tests:
- `postmark-email-sender.spec.ts` — assert stream='broadcast' for welcome trigger; 'outbound' for payment_failed; default broadcast for unknown.

**One-time ops:** create the `broadcast` Message Stream in the production Postmark server via dashboard. Documented in the deployment runbook.

### 1.2 Warmup curve

`services/api/src/modules/drafts/throttle/warmup.ts` (new file):
```ts
export function warmupHourlyBudget(domainVerifiedAt: Date | null, now: Date): number | null {
  if (domainVerifiedAt === null) return 0; // unverified → no sends (existing gate)
  const days = Math.floor((now.getTime() - domainVerifiedAt.getTime()) / 86_400_000);
  if (days < 0) return 0;
  if (days <= 1)  return  4;
  if (days <= 3)  return 17;
  if (days <= 6)  return 33;
  if (days <= 9)  return 50;
  if (days <= 13) return 125;
  if (days <= 16) return 250;
  if (days <= 20) return 416;
  return null; // null = no warmup cap; use plan ceiling
}
```

Tests cover day-0, day-1, day-2 (transition), day-21, day-22 (curve end).

### 1.3 Dynamic bounce/complaint throttle

`services/api/src/modules/drafts/throttle/health-check.ts` (new file):
```ts
export interface ProjectHealth {
  bounceRate: number;       // 0..1
  complaintRate: number;    // 0..1
  recentSends: number;
  multiplier: 1.0 | 0.5 | 0.0;
  pauseReason?: 'bounce_too_high' | 'complaint_too_high';
}

export async function fetchProjectHealth(prisma, projectId, now): Promise<ProjectHealth>
```

Query reads `email_send_logs` for `sent_at >= now - 24h` and counts:
- `total = count(*)`
- `bounced = count(* WHERE bounced_at IS NOT NULL)`
- `complained = count(* WHERE complained_at IS NOT NULL)`

Multiplier rules in the doc-comment.

When `multiplier=0` and project is currently active, the function emits a side effect: set `Settings.autoSendEnabled=false` for the project and insert an Insight row (`kind='bounce_throttle_pause'`) so the founder sees a red banner on next dashboard load.

### 1.4 Plan-tiered base budget

`packages/shared/src/billing.ts`: add
```ts
export const PLAN_HOURLY_SEND_BUDGET = {
  trial:      20,
  startup:    50,
  growing:   200,
  scale:     500,
  enterprise: 2000,
} as const;
```

### 1.5 Wire it together

`services/api/src/modules/drafts/throttle/compute-budget.ts` (new):
```ts
export async function computeHourlyBudget(prisma, project, now): Promise<{ budget: number; reasons: string[] }> {
  const base = PLAN_HOURLY_SEND_BUDGET[project.plan];
  const warmup = warmupHourlyBudget(project.domain.dkim_verified_at, now);
  const ceiling = warmup === null ? base : Math.min(base, warmup);
  const health = await fetchProjectHealth(prisma, project.id, now);
  return {
    budget: Math.floor(ceiling * health.multiplier),
    reasons: [/* warmup_cap, plan_cap, bounce_halved, complaint_paused, ... */]
  };
}
```

`drafts-deadline.processor.ts:42`: replace `const HOURLY_SEND_BUDGET = 20` with a call to `computeHourlyBudget(project)` per project on each tick.

## Tests

- `warmup.spec.ts` — 24 cases (one per day 0-23) asserting expected /h budget.
- `health-check.spec.ts` — bounce thresholds at 4.9% / 5.0% / 5.1% / 7.9% / 8.0% / 8.1%; complaint thresholds at 0.04% / 0.05% / 0.06% / 0.09% / 0.1% / 0.11%; recovery (rate drops under threshold).
- `compute-budget.spec.ts` — full composition: trial+day-1 → 4; growing+day-30+healthy → 200; scale+day-25+bounce-6% → 250.
- `postmark-email-sender.spec.ts` (extended) — stream selection per trigger.
- Integration: `drafts-deadline.processor.spec.ts` — assert tick respects the composed budget.

## Rollout

1. Land the throttle + warmup + health code with feature-flag `DELIVERABILITY_TIER_1=false` so the current 20/h behavior keeps shipping while staging tests.
2. Stage flip in staging Postmark server. Verify broadcast stream attached to test domain.
3. Create production `broadcast` stream via Postmark dashboard.
4. Flip `DELIVERABILITY_TIER_1=true` in production. Monitor next 24h: bounce/complaint rates, throttle decisions logged.
5. Remove the feature flag after one clean week.

## Open follow-ups (Tier 2 + 3)

Not in scope of this doc; tracked for next sprints:
- Pre-flight email verification (Kickbox / ZeroBounce) before sending to never-attempted addresses.
- Engagement-based auto-suppression (zero opens in last 20 sends → suppress).
- Per-Scale-customer dedicated IP at $50/mo when crossing 300k+/mo per IP.
- Per-project SPF alignment verification on domain verify.
