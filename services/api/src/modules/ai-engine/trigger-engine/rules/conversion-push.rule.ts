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
  const { trialDayMin, trialDayMax } = predicate;

  // Cooldown: one conversion_push per (trialDayMax - trialDayMin + 1)
  // day window per user. Without this, the cron re-emits hourly for
  // the full 6-day window per user.
  const windowDays = Math.max(1, trialDayMax - trialDayMin + 1);
  const cooldownStart = DateTime.utc().minus({ days: windowDays }).toJSDate();

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'trial',
      manuallyDisabled: false,
      suppressTriggersUntil: null,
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

  const now = DateTime.utc();
  return users
    .filter((u) => {
      const startedAt = startByUser.get(u.id);
      if (!startedAt) return false;
      const trialDay = Math.floor(now.diff(DateTime.fromJSDate(startedAt), 'days').days) + 1;
      return trialDay >= trialDayMin && trialDay <= trialDayMax;
    })
    .map((u) => ({ trackedUserId: u.id, ruleName: 'conversion_push' satisfies TriggerRule }));
}
