/**
 * WinBackRule (churned_reactivation) matcher.
 *
 * Matches TrackedUsers who:
 *   - lifecycle_stage = 'churned'
 *   - have been churned for ≥ minDaysSinceCancel days (anchor: stageEnteredAt)
 *
 * Cooldown via drafts.none so the cron does not re-emit hourly.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';
import { ChurnedReactivationPredicate } from './predicate-types.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export interface WinBackMatcherCtx {
  projectId: string;
  predicate: ChurnedReactivationPredicate;
  prisma: PrismaService;
}

export async function winBackRule(ctx: WinBackMatcherCtx): Promise<RuleMatch[]> {
  const { projectId, predicate, prisma } = ctx;
  const { minDaysSinceCancel, cooldownDays } = predicate;

  const now = DateTime.utc();
  const cutoff = now.minus({ days: minDaysSinceCancel }).toJSDate();
  // Cooldown is independent of `minDaysSinceCancel` (default 30d).
  // Churned users should not be pinged frequently — one winback per
  // cycle to avoid the "marketing harassment of cancelled customers"
  // anti-pattern.
  const cooldownStart = now.minus({ days: cooldownDays }).toJSDate();

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'churned',
      manuallyDisabled: false,
      suppressTriggersUntil: null,
      negativelyRepliedAt: null,
      // stageEnteredAt — the wall-clock of the most recent transition
      // INTO `churned`. Pre-2026-05-27 this rule used `updatedAt`,
      // which was touched by every row write (lastEventAt refresh,
      // engagement score, traits) and never held the cutoff for an
      // active user; the rule silently never fired in production.
      stageEnteredAt: { lte: cutoff },
      drafts: {
        none: {
          triggerRule: 'churned_reactivation',
          createdAt: { gte: cooldownStart },
        },
      },
    },
    select: { id: true },
  });

  return users.map((u) => ({
    trackedUserId: u.id,
    ruleName: 'churned_reactivation' satisfies TriggerRule,
  }));
}
