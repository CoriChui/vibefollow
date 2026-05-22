/**
 * WinBackRule (churned_reactivation) matcher.
 *
 * Matches TrackedUsers who:
 *   - lifecycle_stage = 'churned'
 *   - have been churned for minDaysSinceCancel+ days (updatedAt <= now - minDaysSinceCancel as proxy)
 *
 * v0 stand-in: uses `updatedAt` as a proxy for when the stage was last set to churned.
 * A future feature may add an explicit `stage_changed_at` column.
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
  const { minDaysSinceCancel } = predicate;

  const cutoff = DateTime.utc().minus({ days: minDaysSinceCancel }).toJSDate();

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'churned',
      manuallyDisabled: false,
      suppressTriggersUntil: null,
      updatedAt: { lte: cutoff },
    },
    select: { id: true },
  });

  return users.map((u) => ({
    trackedUserId: u.id,
    ruleName: 'churned_reactivation' satisfies TriggerRule,
  }));
}
