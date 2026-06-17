# Dormant Signup Re-engagement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Re-engage long-dormant never-activated signups by sweeping `signed_up`/`onboarding` users inactive ≥7 days into `at_risk` (with an onboarding-overlap guard), so the existing `at_risk_winback` rule follows them up — capped at 3 attempts per at-risk spell.

**Architecture:** Two changes to existing files — (1) a new set-based `UPDATE` in `LifecycleSweeperProcessor` (the nightly `at-risk-sweep` job) that promotes dormant signed_up/onboarding users to `at_risk`, anchoring `stage_entered_at` on their real last-activity so the winback fires next tick; (2) a spell-scoped 3-attempt cap added to `reEngagementRule`. Plus two new constants. No new rule, no new email template, no migration.

**Tech Stack:** NestJS 11 + Prisma 6 (raw SQL for the sweep), Jest (TZ=UTC), Luxon.

**Branch:** `feat/dormant-signup-winback` (created off `main`; spec already committed there).

**Spec:** `docs/superpowers/specs/2026-06-17-dormant-signup-reengagement-design.md`.

---

## Context the implementer needs (read first)

- **Sweeper** — `services/api/src/modules/lifecycle/lifecycle-sweeper.processor.ts`. `process(job)` handles `job.name === 'at-risk-sweep'` and runs three `await this.prisma.$executeRaw\`UPDATE tracked_users …\`` blocks today: (1) `activated/converted → at_risk` (sets `stage_entered_at = now()`), (2) `cancelled → churned`, (3) engagement decay. It returns `{ atRiskAffected, churnedAffected, engagementDecayed, scannedAt }` and logs them. Mirror block style exactly. Interval literals use `Prisma.raw(\`'${CONST} days'\`)` because Prisma can't parameterize an INTERVAL value. `import { Prisma } from '@prisma/client'` is already at the top.
- **Constants** — `services/api/src/modules/lifecycle/lifecycle.constants.ts` currently exports `AT_RISK_INACTIVE_DAYS = 3`, `CHURN_AFTER_CANCEL_DAYS = 30`, `ENGAGEMENT_WINDOW_DAYS = 30`, `AT_RISK_CRON_SCHEDULE`, `TERMINAL_STAGES`, engagement caps.
- **Re-engagement rule** — `services/api/src/modules/ai-engine/trigger-engine/rules/re-engagement.rule.ts`. `reEngagementRule(ctx: { projectId, predicate: AtRiskWinbackPredicate, prisma })` does one `prisma.trackedUser.findMany({ where: { projectId, lifecycleStage:'at_risk', manuallyDisabled:false, suppressTriggersUntil:null, negativelyRepliedAt:null, stageEnteredAt:{ lte: cutoff }, drafts:{ none:{ triggerRule:'at_risk_winback', createdAt:{ gte: cooldownStart } } } }, select:{ id:true } })` and maps to `{ trackedUserId, ruleName:'at_risk_winback' }`. `predicate` = `{ minDaysInactive, cooldownDays }` (defaults `{ minDaysInactive: 3, cooldownDays: 14 }` from `predicate-types.ts`).
- **DB names:** `tracked_users` (cols `lifecycle_stage`, `stage_entered_at`, `last_event_at`, `created_at`, `manually_disabled`, `suppress_triggers_until`, `negatively_replied_at`, `updated_at`); `drafts` (cols `tracked_user_id`, `trigger_rule`, `created_at`). Prisma models: `TrackedUser` (camelCase fields), `Draft` (`triggerRule`, `trackedUserId`, `createdAt`).
- **Test patterns:** sweeper spec (`lifecycle-sweeper.processor.spec.ts`) uses `jest.useFakeTimers()` + `setSystemTime(FIXED_NOW)`, mocks `PrismaService` as `{ $executeRaw: jest.fn() }`, builds the processor via `Test.createTestingModule`. The rule spec (`re-engagement.rule.spec.ts`) uses fake timers + `defaultPredicateFor('at_risk_winback')` + a hand-rolled `makePrisma(users)` returning `{ trackedUser: { findMany: jest.fn().mockResolvedValue(users) } }`.

**Conventions:** no `any`, no floating promises, Conventional Commits lowercase subject, NO AI attribution. api tests `TZ=UTC`.

---

## Task 1: Sweeper promotes dormant signed_up/onboarding → at_risk

**Files:**
- Modify: `services/api/src/modules/lifecycle/lifecycle.constants.ts`
- Modify: `services/api/src/modules/lifecycle/lifecycle-sweeper.processor.ts`
- Test: `services/api/src/modules/lifecycle/lifecycle-sweeper.processor.spec.ts`

- [ ] **Step 1: Add constants.** In `lifecycle.constants.ts`, after `AT_RISK_INACTIVE_DAYS`:
```ts
/**
 * Days of total inactivity before a never-activated signup (signed_up /
 * onboarding) is swept into at_risk so the at_risk_winback rule re-engages it.
 * Longer than AT_RISK_INACTIVE_DAYS (3) because activated users earned a fast
 * winback; cold signups get a wider grace window past the onboarding nudges.
 */
export const DORMANT_SIGNUP_INACTIVE_DAYS = 7;

/** Max at_risk_winback attempts per at-risk spell (see re-engagement.rule). */
export const AT_RISK_WINBACK_MAX_ATTEMPTS = 3;
```

- [ ] **Step 2: Write the failing test.** Add to `lifecycle-sweeper.processor.spec.ts` (the prisma mock already only has `$executeRaw`; the new block is a 4th `$executeRaw` call). The existing tests assert `$executeRaw` is called; add a focused describe that inspects the new block's SQL via the tagged-template args. Mock returns per call so the return object is populated:
```ts
it('promotes dormant signed_up/onboarding users to at_risk (4th update block)', async () => {
  // $executeRaw is called 4x now: at_risk, churned, engagement, dormant-signup
  prisma.$executeRaw
    .mockResolvedValueOnce(2) // activated/converted -> at_risk
    .mockResolvedValueOnce(1) // cancelled -> churned
    .mockResolvedValueOnce(3) // engagement decay
    .mockResolvedValueOnce(5); // NEW dormant signup -> at_risk

  const result = await processor.process(makeJob('at-risk-sweep'));

  expect(prisma.$executeRaw).toHaveBeenCalledTimes(4);
  expect(result).toMatchObject({ dormantSignupAffected: 5 });

  // Inspect the 4th call's SQL template strings (Prisma tagged template:
  // call args are [TemplateStringsArray, ...values]).
  const fourth = prisma.$executeRaw.mock.calls[3];
  const sql = (fourth[0] as readonly string[]).join(' ');
  expect(sql).toMatch(/UPDATE tracked_users/i);
  expect(sql).toMatch(/lifecycle_stage IN \('signed_up', 'onboarding'\)/i);
  expect(sql).toMatch(/stage_entered_at = COALESCE\(tu\.last_event_at, tu\.created_at\)/i);
  expect(sql).toMatch(/NOT EXISTS/i);
  expect(sql).toMatch(/'welcome', 'onboarding_stall', 'activation_nudge'/);
});
```
Also assert the existing 3 blocks are unchanged: keep/adjust the prior tests so they expect 4 calls and the new return key. If a prior test asserted `toHaveBeenCalledTimes(3)`, bump it to `4` and add the 4th `mockResolvedValueOnce`.

- [ ] **Step 3: Run → FAIL.** `cd services/api && pnpm exec jest src/modules/lifecycle/lifecycle-sweeper.processor.spec.ts`
Expected: FAIL (only 3 calls; `dormantSignupAffected` undefined).

- [ ] **Step 4: Implement.** In `lifecycle-sweeper.processor.ts`:
  - Import the constant: `import { AT_RISK_INACTIVE_DAYS, CHURN_AFTER_CANCEL_DAYS, ENGAGEMENT_WINDOW_DAYS, DORMANT_SIGNUP_INACTIVE_DAYS } from './lifecycle.constants.js';`
  - After block 3 (engagement decay) and before the log/return, add:
```ts
    // 4. Re-engage never-activated signups: signed_up/onboarding users dormant
    //    for >= DORMANT_SIGNUP_INACTIVE_DAYS get promoted to at_risk so the
    //    at_risk_winback rule picks them up. Without this they sit in
    //    signed_up/onboarding forever (the welcome/onboarding nudges fire once
    //    early, then nothing). COALESCE(last_event_at, created_at) covers
    //    /v1/users upserts that never emitted an event.
    //
    //    stage_entered_at = COALESCE(last_event_at, created_at) — the real
    //    moment they went quiet (>= 7d ago). This satisfies at_risk_winback's
    //    `stageEnteredAt <= now() - minDaysInactive` gate (default 3d)
    //    immediately, so the winback fires on the next trigger tick rather than
    //    waiting another dwell window.
    //
    //    Overlap guard: skip users who received a welcome/onboarding_stall/
    //    activation_nudge draft in the last DORMANT_SIGNUP_INACTIVE_DAYS days,
    //    so a winback never stacks on an in-flight onboarding nudge sequence.
    const dormantSignupAffected = await this.prisma.$executeRaw`
      UPDATE tracked_users tu
        SET lifecycle_stage = 'at_risk',
            stage_entered_at = COALESCE(tu.last_event_at, tu.created_at),
            updated_at = now()
      WHERE tu.lifecycle_stage IN ('signed_up', 'onboarding')
        AND tu.manually_disabled = false
        AND tu.suppress_triggers_until IS NULL
        AND tu.negatively_replied_at IS NULL
        AND COALESCE(tu.last_event_at, tu.created_at)
              < now() - INTERVAL ${Prisma.raw(`'${DORMANT_SIGNUP_INACTIVE_DAYS} days'`)}
        AND NOT EXISTS (
          SELECT 1 FROM drafts d
          WHERE d.tracked_user_id = tu.id
            AND d.trigger_rule IN ('welcome', 'onboarding_stall', 'activation_nudge')
            AND d.created_at >= now() - INTERVAL ${Prisma.raw(`'${DORMANT_SIGNUP_INACTIVE_DAYS} days'`)}
        )
    `;
```
  - Add `dormantSignupAffected` to the `this.logger.log({...})` payload and to the returned object + its return type:
```ts
  async process(job: Job): Promise<{
    atRiskAffected: number;
    churnedAffected: number;
    engagementDecayed: number;
    dormantSignupAffected: number;
    scannedAt: string;
  }> {
```
  and in the `job.name !== 'at-risk-sweep'` early-return object, add `dormantSignupAffected: 0`.

- [ ] **Step 5: Run → PASS.** `cd services/api && pnpm exec jest src/modules/lifecycle/lifecycle-sweeper.processor.spec.ts`

- [ ] **Step 6: Typecheck + commit.**
```bash
cd /Users/konstantintsoy/Desktop/web/ai-followups
pnpm turbo check-types --filter=@ai-revenue-manager/api 2>&1 | tail -2
git add services/api/src/modules/lifecycle/lifecycle.constants.ts services/api/src/modules/lifecycle/lifecycle-sweeper.processor.ts services/api/src/modules/lifecycle/lifecycle-sweeper.processor.spec.ts
git commit -m "feat(api): sweep dormant never-activated signups into at_risk for winback"
```

---

## Task 2: Cap at_risk_winback at 3 attempts per spell

**Files:**
- Modify: `services/api/src/modules/ai-engine/trigger-engine/rules/re-engagement.rule.ts`
- Test: `services/api/src/modules/ai-engine/trigger-engine/rules/re-engagement.rule.spec.ts`

- [ ] **Step 1: Write the failing tests.** Extend `makePrisma` so it can also serve `draft.findMany`, then add cap tests:
```ts
function makePrisma(
  users: Array<{ id: string; stageEnteredAt: Date }>,
  winbackDrafts: Array<{ trackedUserId: string; createdAt: Date }> = [],
) {
  return {
    trackedUser: { findMany: jest.fn().mockResolvedValue(users) },
    draft: { findMany: jest.fn().mockResolvedValue(winbackDrafts) },
  };
}

it('excludes a user who already has 3 at_risk_winback drafts this spell', async () => {
  const stageEnteredAt = new Date('2024-06-01T00:00:00.000Z');
  const prisma = makePrisma(
    [{ id: 'u1', stageEnteredAt }],
    [
      { trackedUserId: 'u1', createdAt: new Date('2024-06-02T00:00:00.000Z') },
      { trackedUserId: 'u1', createdAt: new Date('2024-06-04T00:00:00.000Z') },
      { trackedUserId: 'u1', createdAt: new Date('2024-06-06T00:00:00.000Z') },
    ],
  );
  const result = await reEngagementRule({
    projectId: 'p1', predicate: defaultPredicate, prisma: prisma as never,
  });
  expect(result).toEqual([]);
});

it('includes a user with only 2 winback drafts this spell', async () => {
  const stageEnteredAt = new Date('2024-06-01T00:00:00.000Z');
  const prisma = makePrisma(
    [{ id: 'u1', stageEnteredAt }],
    [
      { trackedUserId: 'u1', createdAt: new Date('2024-06-02T00:00:00.000Z') },
      { trackedUserId: 'u1', createdAt: new Date('2024-06-04T00:00:00.000Z') },
    ],
  );
  const result = await reEngagementRule({
    projectId: 'p1', predicate: defaultPredicate, prisma: prisma as never,
  });
  expect(result).toEqual([{ trackedUserId: 'u1', ruleName: 'at_risk_winback' }]);
});

it('ignores winback drafts created before the current stageEnteredAt (spell-scoped)', async () => {
  const stageEnteredAt = new Date('2024-06-05T00:00:00.000Z');
  const prisma = makePrisma(
    [{ id: 'u1', stageEnteredAt }],
    [
      // 3 drafts but all before this spell's stageEnteredAt → don't count
      { trackedUserId: 'u1', createdAt: new Date('2024-05-01T00:00:00.000Z') },
      { trackedUserId: 'u1', createdAt: new Date('2024-05-03T00:00:00.000Z') },
      { trackedUserId: 'u1', createdAt: new Date('2024-05-05T00:00:00.000Z') },
    ],
  );
  const result = await reEngagementRule({
    projectId: 'p1', predicate: defaultPredicate, prisma: prisma as never,
  });
  expect(result).toEqual([{ trackedUserId: 'u1', ruleName: 'at_risk_winback' }]);
});
```
Update the EXISTING passing tests: `makePrisma` users now need a `stageEnteredAt` field (add e.g. `new Date('2024-06-01T00:00:00.000Z')` to each existing fixture user) and pass `[]` for winbackDrafts where none exist.

- [ ] **Step 2: Run → FAIL.** `cd services/api && pnpm exec jest src/modules/ai-engine/trigger-engine/rules/re-engagement.rule.spec.ts`
Expected: FAIL (`draft` undefined / cap not applied).

- [ ] **Step 3: Implement the cap.** In `re-engagement.rule.ts`:
  - Import the cap: `import { AT_RISK_WINBACK_MAX_ATTEMPTS } from '../../../lifecycle/lifecycle.constants.js';`
  - Change the `findMany` select to include `stageEnteredAt`: `select: { id: true, stageEnteredAt: true }`.
  - After the `findMany`, before mapping, add the spell-scoped cap (one extra query, no N+1):
```ts
  if (users.length === 0) return [];

  // Spell-scoped attempt cap: count at_risk_winback drafts created since each
  // user's CURRENT stage_entered_at. Drafts from a prior at-risk spell (before
  // the user re-activated and lapsed again) don't count — the cap resets on
  // re-entry. One query for all candidates, then count in memory.
  const winbackDrafts = await prisma.draft.findMany({
    where: {
      trackedUserId: { in: users.map((u) => u.id) },
      triggerRule: 'at_risk_winback',
    },
    select: { trackedUserId: true, createdAt: true },
  });

  const eligible = users.filter((u) => {
    const attemptsThisSpell = winbackDrafts.filter(
      (d) => d.trackedUserId === u.id && d.createdAt >= u.stageEnteredAt,
    ).length;
    return attemptsThisSpell < AT_RISK_WINBACK_MAX_ATTEMPTS;
  });

  return eligible.map((u) => ({
    trackedUserId: u.id,
    ruleName: 'at_risk_winback' satisfies TriggerRule,
  }));
```
  (Remove the old `return users.map(...)`.)
  - Update the `ReEngagementMatcherCtx`/prisma typing if it's a concrete `PrismaService` — `prisma.draft.findMany` is already on `PrismaService`, so no type change needed beyond what `PrismaService` exposes.

- [ ] **Step 4: Run → PASS.** `cd services/api && pnpm exec jest src/modules/ai-engine/trigger-engine/rules/re-engagement.rule.spec.ts`

- [ ] **Step 5: Typecheck + commit.**
```bash
cd /Users/konstantintsoy/Desktop/web/ai-followups
pnpm turbo check-types --filter=@ai-revenue-manager/api 2>&1 | tail -2
git add services/api/src/modules/ai-engine/trigger-engine/rules/re-engagement.rule.ts services/api/src/modules/ai-engine/trigger-engine/rules/re-engagement.rule.spec.ts
git commit -m "feat(api): cap at_risk_winback at 3 attempts per at-risk spell"
```

---

## Task 3: Verify + final review

- [ ] **Step 1: Full gates.**
```bash
cd /Users/konstantintsoy/Desktop/web/ai-followups/services/api && pnpm exec jest src/modules/lifecycle src/modules/ai-engine/trigger-engine 2>&1 | tail -6
cd /Users/konstantintsoy/Desktop/web/ai-followups && pnpm turbo check-types lint --filter=@ai-revenue-manager/api 2>&1 | tail -3
```
All green.

- [ ] **Step 2: Final review.** Dispatch a reviewer over `git diff main...feat/dormant-signup-winback`: the new sweep block is additive + set-based (no change to the existing 3 blocks); `stage_entered_at = COALESCE(last_event_at, created_at)` is correct (fires next tick, respects per-project minDaysInactive); the overlap guard `NOT EXISTS` excludes recently-nudged users; terminal/suppressed users excluded; the cap is spell-scoped (counts only drafts since the current `stageEnteredAt`) and applies to the whole `at_risk_winback` rule (incl. the activated path) as intended; no `any`/floating promises; constants documented.

---

## Self-Review Notes

- **Spec coverage:** sweeper promotion (signed_up+onboarding, ≥7d, COALESCE, overlap guard, stage_entered_at anchoring) → Task 1; constants → Task 1; 3-attempt spell-scoped cap incl. global application → Task 2; verification → Task 3. Non-goals (no new rule/template/migration, trial untouched, ingestion untouched) are respected — the only files touched are the two logic files + constants + their specs.
- **Type consistency:** `dormantSignupAffected` added to the processor return type and both return paths; `reEngagementRule` still returns `{ trackedUserId, ruleName }[]`; the rule's `findMany` select now includes `stageEnteredAt` (used by the cap filter); `AT_RISK_WINBACK_MAX_ATTEMPTS`/`DORMANT_SIGNUP_INACTIVE_DAYS` imported from the same `lifecycle.constants.ts` they're defined in.
- **No placeholders:** every step has concrete SQL/TS + exact commands.
- **Risk:** the cap's `draft.findMany` over candidate ids is one extra query per project-tick; candidate sets are already filtered by stage+cooldown+suppression, so it's bounded. No N+1.
