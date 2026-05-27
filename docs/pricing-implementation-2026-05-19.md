# Pricing implementation plan

**Status:** Draft v1 · Owner: solo founder team · Last updated: 2026-05-19

Phased implementation of the monetization plan agreed in this session: 3 tiers
(Startup $49 / Growing $199 / Scale $449), 25% annual discount, 14-day no-CC
trial, 30-day money-back guarantee, soft-throttle at 110%, no auto-downgrade,
no free plan. Anchored against existing `services/api/src/modules/metering/`
(REQ-091, already populated) and the constraint that Stripe is deferred per
REQ-092 until enough paying customers warrant it.

## Phase 0 — What already exists (no work)

| Piece | Where |
|---|---|
| Monthly usage rollup (emails, drafts, replies, sender quality) | `services/api/src/modules/metering/monthly-usage.service.ts` |
| `MonthlyUsage` table with `(projectId, yearMonth)` unique | `prisma/schema.prisma` line 781 |
| Per-project timezone for month boundaries | `Project.timezone` |
| Email send audit (now ON DELETE SET NULL) | `email_send_logs` |
| Plan-state denormalisation on user (planName / planInterval / planMrr) | `TrackedUser` lines 191-194 |

The lifecycle service already drives all the stage transitions we need to
count "active nurtured users". No engine changes required.

---

## Phase 1 — Manual billing + metering widget (target: this week, ~1 day)

**Goal:** publish pricing publicly, show per-project usage in admin, invoice
manually for the first 5-10 customers. No Stripe code yet.

### 1.1 Define the billable unit in code

Add to `MonthlyUsage`:

```prisma
model MonthlyUsage {
  // ... existing
  activeNurturedUsers Int @default(0) @map("active_nurtured_users")
}
```

Migration `20260520_monthly_usage_active_nurtured`:

```sql
ALTER TABLE "monthly_usages" ADD COLUMN "active_nurtured_users" INTEGER NOT NULL DEFAULT 0;
```

Update `MonthlyUsageService.recomputeForProject` to count:

```ts
const activeNurturedUsers = await this.prisma.trackedUser.count({
  where: {
    projectId,
    lifecycleStage: { in: ['onboarding', 'trial', 'activated', 'converted', 'past_due', 'at_risk'] },
    // Sent at least one draft this month
    drafts: {
      some: {
        createdAt: { gte: monthStart, lt: monthEnd },
        status: { in: ['auto_sent', 'sent_manual', 'approved', 'edited'] },
      },
    },
  },
});
```

The eligible-stages list deliberately excludes `signed_up` (no event yet),
`cancelled`, `churned`, `unsubscribed` (terminal). It includes `converted`
and `past_due` because Vibefollow keeps nurturing those — expansion + payment
recovery emails carry real cost and real value.

### 1.2 Add Plan field on Project

```prisma
enum Plan {
  trial          // 14-day no-CC trial
  startup
  growing
  scale
  enterprise
}

model Project {
  // ... existing
  plan                Plan      @default(trial)
  planAnniversary     DateTime? @map("plan_anniversary") @db.Timestamptz
  planExpiresAt       DateTime? @map("plan_expires_at") @db.Timestamptz  // trial expiry
}
```

Migration `20260520_project_plan`. Backfill existing 2 prod projects to their
manually-assigned tier (likely StartClaw = `startup`, Get Vibe SEO = `trial`).

### 1.3 Tier limits as a constant

`packages/shared/src/billing.ts`:

```ts
export const PLAN_LIMITS = {
  trial:      { activeNurturedUsers: 500, projects: 1 },
  startup:    { activeNurturedUsers: 500, projects: 1 },
  growing:    { activeNurturedUsers: 2_000, projects: 3 },
  scale:      { activeNurturedUsers: 8_000, projects: 10 },
  enterprise: { activeNurturedUsers: Infinity, projects: Infinity },
} as const;

export const SOFT_THROTTLE_RATIO = 1.10;
```

### 1.4 Public pricing page

`apps/web/src/routes/pricing.tsx` — static, SEO-friendly, matches the spec's
copy (§6) verbatim except entry price ($49 not $79). Three tier cards + FAQ
+ "Start free trial" CTA → signup flow. No auth required to view.

Hosted at the canonical app domain `app.vibefollow.com/pricing`.

### 1.5 Admin "Usage vs Plan" widget

`apps/web/src/routes/admin/billing-overview.tsx` (founder-only, behind admin
role check). Lists all projects in a table:

| Project | Plan | Active nurtured (this month) | Limit | % | Status |
|---|---|---|---|---|---|
| StartClaw | startup | 14 / 500 | 2.8% | OK |
| Get Vibe SEO | trial | 0 / 500 | 0% | Trial day 4 |

Adds a quick-action column: "send invoice" link (mailto: with prefilled
amount), "mark paid", "extend trial". Backend just exposes
`GET /api/admin/projects/billing-overview` returning the join.

### 1.6 Phase-1 deliverables

- [ ] Migration `20260520_monthly_usage_active_nurtured`
- [ ] Migration `20260520_project_plan`
- [ ] `MonthlyUsageService.recomputeForProject` updated to populate the new field
- [ ] `PLAN_LIMITS` constant in shared
- [ ] `GET /api/admin/projects/billing-overview` endpoint
- [ ] Admin billing-overview page
- [ ] Public pricing page
- [ ] Backfill prod projects to assigned plans

**Effort:** 1 day. **Risk:** low. **Reversible:** entirely.

---

## Phase 2 — Stripe Checkout, Startup monthly only (when 5+ paying customers, target ~Q3 2026, ~1 week)

**Goal:** anyone can self-serve sign up and pay $49/month via Stripe Checkout
without founder involvement.

### 2.1 Stripe setup

- One Product: "Vibefollow Startup".
- One Price: $49/mo recurring, USD, monthly billing.
- One promotion code: `LAUNCH20` (or similar) for early customers.
- Webhook endpoint: `POST /api/billing/stripe-webhook` with signing-secret verification.

### 2.2 Schema additions

```prisma
model Subscription {
  id                    String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  projectId             String   @unique @map("project_id") @db.Uuid
  stripeCustomerId      String   @map("stripe_customer_id")
  stripeSubscriptionId  String   @unique @map("stripe_subscription_id")
  status                String   // active | past_due | cancelled | trialing
  currentPeriodEnd      DateTime @map("current_period_end") @db.Timestamptz
  cancelAtPeriodEnd     Boolean  @default(false) @map("cancel_at_period_end")
  createdAt             DateTime @default(now()) @map("created_at") @db.Timestamptz
  updatedAt             DateTime @updatedAt @map("updated_at") @db.Timestamptz

  project Project @relation(fields: [projectId], references: [id], onDelete: Cascade)

  @@map("subscriptions")
}
```

### 2.3 Webhook handler

Handles only these Stripe events for V2:

| Event | Action |
|---|---|
| `customer.subscription.created` | Upsert Subscription, set Project.plan='startup' |
| `customer.subscription.updated` | Sync status + currentPeriodEnd + cancelAtPeriodEnd |
| `customer.subscription.deleted` | Project.plan='trial' (or expired state), keep subscription row for audit |
| `invoice.payment_failed` | Log only; no in-app effect in V2 (Stripe handles retries) |

All other events return 200 OK and discard. The webhook is idempotent on
`stripeSubscriptionId`.

### 2.4 Trial → paid flow

- Project starts with `plan=trial`, `planExpiresAt = now + 14d`.
- Day 12: in-app banner + email "trial ends in 2 days — lock in monthly $49".
- Day 14: trial expires.
  - Read-only mode: dashboard accessible, no new drafts generated, hourly
    cron skips the project (extend the existing `Project.status === 'active'`
    gate to also check `plan != 'trial' || planExpiresAt > now`).
  - After 30 days of read-only → `Project.status='paused_manual'`.

### 2.5 Soft-throttle at 110%

In the trigger-rules cron, before enqueueing drafts, check:

```ts
const monthly = await this.prisma.monthlyUsage.findUnique({
  where: { projectId_yearMonth: { projectId, yearMonth: currentMonth } },
});
const limit = PLAN_LIMITS[project.plan].activeNurturedUsers;
if (monthly && monthly.activeNurturedUsers >= limit * SOFT_THROTTLE_RATIO) {
  // Skip new-user enrolments; keep nurturing existing actives
  this.logger.log({ projectId, count: monthly.activeNurturedUsers, limit }, 'soft-throttle: skipping new-user intake');
  return { survivors: [], reason: 'soft_throttled' };
}
```

Plus one threshold email at 100% (single notification, not three — spec
§3.1 has 80/100/110; we ship just 100 for V2). Cron at start of each day
checks projects at-or-above 100% and emails the founder via Postmark.

### 2.6 Self-serve cancel

`apps/web/src/routes/settings/billing.tsx`:
- "Cancel subscription" button → POST `/api/billing/cancel` → `stripe.subscriptions.update({ cancel_at_period_end: true })`.
- Banner: "your subscription ends on YYYY-MM-DD, no further charges".
- Re-activate before period end: another button calls subscriptions.update to flip the flag back.

### 2.7 Money-back guarantee

Out of code. Stripe's portal-issued refund. Internal Slack/email rule: any
refund request within 30 days of first invoice → issue full refund. Log it
in an `agent_actions` row for audit.

### 2.8 Phase-2 deliverables

- [ ] Stripe product + price + webhook configured (manual, Stripe dashboard)
- [ ] Migration `20260601_subscription_table`
- [ ] Webhook handler with signing-secret verification + idempotency
- [ ] Checkout-redirect endpoint
- [ ] Trial expiry cron (daily, marks `planExpiresAt < now` projects read-only)
- [ ] Soft-throttle in trigger-rules cron
- [ ] 100% threshold email cron
- [ ] Self-serve cancel UI + endpoint
- [ ] Settings page billing tab

**Effort:** 1 week. **Risk:** medium (Stripe webhook is non-trivial to test
locally; use Stripe CLI + sandbox keys). **Reversible:** subscriptions can
all be cancelled and refunded if needed.

---

## Phase 3 — Multi-tier + annual + full edge cases (when 20+ customers, ~Q1 2027, ~2 weeks)

**Goal:** the full spec. Annual plans, Growing + Scale tiers, mid-month
upgrades with proration, customer portal, COGS dashboard.

### 3.1 Stripe additions

Add 5 more SKUs:
- Growing monthly $199, Growing annual $1,791
- Scale monthly $449, Scale annual $4,041
- Startup annual $711

Stripe's prebuilt customer portal handles plan switches + payment-method
updates + invoice history. Enable it from the Stripe dashboard, link to it
from settings.

### 3.2 Upgrade / downgrade logic

| Transition | Behavior |
|---|---|
| Upgrade (any) | Immediate, prorated. Stripe handles via `proration_behavior: 'create_prorations'`. |
| Downgrade monthly | Effective at next renewal. No refund. |
| Downgrade annual | Refund prorated difference at next renewal. |
| Plan change mid-cycle on annual | Disallowed; show "contact us" |

Implement via `POST /api/billing/change-plan` that calls
`stripe.subscriptions.update` with the new price and proration setting.

### 3.3 Auto-downgrade suggestion

Add a `Project.lastDowngradeSuggestedAt` column. Daily cron: for each
project, check if both of the last 2 months had `activeNurturedUsers <
PLAN_LIMITS[plan_below].activeNurturedUsers`. If yes and no suggestion
sent in the last 30 days, email "you've been on Growing but only used 320
users avg over 2 months. Switch to Startup and save $1,200/yr?" with a
deep-link to settings.

No auto-downgrade — solves the "punished for slow months" objection.

### 3.4 80% / 110% threshold emails

Re-enable the two thresholds skipped in Phase 2. Idempotency via
`Project.lastUsageEmailSentAt + lastUsageEmailThreshold`.

### 3.5 Per-customer COGS dashboard

Compute live from existing data:

| Cost | Source |
|---|---|
| LLM tokens (drafts) | `Draft.llmCostMicroUsd` sum for the month |
| LLM tokens (chat) | `ChatSession.totalCostMicroUsd` sum |
| LLM tokens (reply analysis) | sum of analyser cost columns (add if missing) |
| KB embeddings | OpenAI ada-002 rate × token count from `KbChunk.tokenCount` |
| Postmark sends | `EmailSendLog.count` × $0.0002 |

Admin route shows COGS / MRR per project; flag where ratio > 25%.

### 3.6 Multi-product caps (project count)

Project creation endpoint checks the founder's plan's `PLAN_LIMITS.projects`
before allowing a new project. Block with "upgrade to Growing for up to 3
products" if over.

### 3.7 Phase-3 deliverables

- [ ] Stripe products + prices for Growing/Scale/annual (5 new SKUs)
- [ ] Stripe customer portal enabled + linked
- [ ] Mid-month upgrade endpoint with proration
- [ ] Annual downgrade refund logic
- [ ] Auto-downgrade suggestion cron + email
- [ ] 80%/110% threshold emails (in addition to 100%)
- [ ] Per-customer COGS dashboard (admin)
- [ ] Project-count enforcement
- [ ] Migration adding any missing audit columns (`lastUsageEmailSentAt`, etc.)

**Effort:** 2 weeks. **Risk:** medium. **Reversible:** every change is
behind feature flags or per-tier.

---

## Cross-cutting / always-on

### Time-to-first-email instrumentation

The single biggest lever for converting trials → paid is shortening the gap
between signup and "this is working." Instrument:

- `Project.firstSignupEventAt` — when the first TrackedUser landed via ingest
- `Project.firstDraftAt` — when the first AI-generated draft was created
- `Project.firstAutoSentAt` — when the first draft auto-sent

Surface these on the admin dashboard. If `firstDraftAt - firstSignupEventAt`
is consistently > 1 hour, there's a setup-flow problem that pricing won't
fix.

### Founder concierge for the first 20 customers

Out of code. Operational practice. For each new paying customer:
1. Schedule a 15-minute onboarding call.
2. Set up their domain DKIM + KB during the call.
3. Send a follow-up DM the next day.

Doesn't scale past 20-50 customers but builds the testimonials + referrals
that fund the first 6 months.

### Pricing experiments

Once Phase 2 is live, treat the $49 price as a hypothesis. After 30 days
with 10+ signups, look at:
- Trial-to-paid conversion (target: 20%+)
- Annual adoption (target: 40%+ on annual within 6 months)
- Churn at month 2 (target: under 8%)

If trial-to-paid is <10%, the price isn't the problem — the product or the
ICP is. If trial-to-paid is healthy but annual is <20%, the discount isn't
attractive enough.

---

## Risks + open questions

1. **Anniversary vs calendar billing.** Phase 1's metering still uses
   calendar month (existing implementation). Phase 2's Stripe-driven
   subscriptions naturally bill on anniversary. The "usage vs plan" widget
   needs to map between the two — for V2, simplest is to keep metering
   monthly-calendar and accept that the displayed percentage is approximate
   in the customer's first cycle.

2. **What about the customer who signs up on day 28 of a month?** They'll
   have ~2 days of metering data on their first cycle. Soft-throttle won't
   meaningfully trigger. Acceptable for V2; for V3 switch metering to
   per-subscription-cycle instead of per-calendar-month.

3. **Refunds via money-back guarantee don't roll back active state.** If a
   customer triggers a refund and we'd previously auto-sent emails on their
   behalf, the emails stay sent (irreversible). Acceptable — refund covers
   the SaaS price, not the impact of the sent emails.

4. **The pricing page at `vibefollow.com/pricing` (marketing site) vs
   `app.vibefollow.com/pricing` (in-app).** Phase 1 ships in-app only.
   Marketing-site copy is a separate task once the marketing site exists.

5. **Stripe Tax / VAT.** Not addressed in V2. If we sell to EU customers
   we need Stripe Tax enabled and prices marked tax-exclusive or
   tax-inclusive. Phase 3 prerequisite.

---

## Summary timeline

| Phase | When | Effort | What unlocks |
|---|---|---|---|
| 1 | this week | 1 day | Public pricing page, admin usage widget, manual invoicing with real data |
| 2 | when 5+ paying | 1 week | Self-serve Stripe Checkout for Startup monthly, soft-throttle, trial expiry |
| 3 | when 20+ paying | 2 weeks | Full multi-tier with annual, customer portal, edge cases |

**Don't build Phase 3 before Phase 2 has proven Phase 1's assumptions.** Most
SaaS waste 60% of pricing engineering on edge cases that never matter at the
customer count where they're built.
