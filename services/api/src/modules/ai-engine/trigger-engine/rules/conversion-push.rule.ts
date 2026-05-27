/**
 * ConversionPushRule (conversion_push) matcher.
 *
 * Matches TrackedUsers currently in the `trial` lifecycle stage whose trial
 * day count falls in the (trialDayMin, trialDayMax) window. Trial day is
 * derived from the most recent `trial_started` event's `occurredAt` — the
 * canonical SDK contract (`users.trialStarted(userId, { trialDays })`).
 *
 * Stage targeting: `trial` (not `activated`). After the Tier-1 promotion
 * landed in lifecycle.service.ts, any user who emits `subscription_changed`
 * skips `activated` and goes directly to `converted` in a single recompute
 * pass — so `activated` is no longer a persisted stage for the trial-then-paid
 * cohort this rule targets. The persistent trial cohort lives at
 * `lifecycleStage='trial'`.
 *
 * Replaces a legacy `traits.is_on_trial` / `traits.trial_started_at` stand-in
 * that no production code path ever wrote — the rule fired zero times for
 * SDK customers.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';
import { ConversionPushPredicate } from './predicate-types.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export interface ConversionPushMatcherCtx {
  projectId: string;
  predicate: ConversionPushPredicate;
  prisma: PrismaService;
}

export async function conversionPushRule(ctx: ConversionPushMatcherCtx): Promise<RuleMatch[]> {
  const { projectId, predicate, prisma } = ctx;
  const { trialDayMin, trialDayMax, cooldownDays } = predicate;

  // Cooldown decoupled from the trial-day window (default 7d).
  const cooldownStart = DateTime.utc().minus({ days: cooldownDays }).toJSDate();

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'trial',
      manuallyDisabled: false,
      suppressTriggersUntil: null,
      negativelyRepliedAt: null,
      drafts: {
        none: {
          triggerRule: 'conversion_push',
          createdAt: { gte: cooldownStart },
        },
      },
    },
    select: { id: true },
  });
  if (users.length === 0) return [];

  const trialStartEvents = await prisma.event.groupBy({
    by: ['trackedUserId'],
    where: { trackedUserId: { in: users.map((u) => u.id) }, name: 'trial_started' },
    _max: { occurredAt: true },
  });
  const startByUser = new Map<string, Date>(
    trialStartEvents
      .filter((r) => r._max.occurredAt !== null)
      .map((r) => [r.trackedUserId, r._max.occurredAt as Date]),
  );

  // UTC ALL THE WAY: both `now` and `startedAt` are anchored to UTC so
  // the day-count is DST-independent. Any future refactor that switches
  // either side to a TZ-aware DateTime must update the boundary math to
  // anchor on the user's local day, or trial-day computations will
  // off-by-one twice a year per DST transition.
  const now = DateTime.utc();
  return users
    .filter((u) => {
      const startedAt = startByUser.get(u.id);
      if (!startedAt) return false;
      const startedAtUtc = DateTime.fromJSDate(startedAt, { zone: 'utc' });
      const trialDay = Math.floor(now.diff(startedAtUtc, 'days').days) + 1;
      return trialDay >= trialDayMin && trialDay <= trialDayMax;
    })
    .map((u) => ({ trackedUserId: u.id, ruleName: 'conversion_push' satisfies TriggerRule }));
}
