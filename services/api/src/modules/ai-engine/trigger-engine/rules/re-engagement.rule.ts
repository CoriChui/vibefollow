/**
 * ReEngagementRule (at_risk_winback) matcher.
 *
 * Matches TrackedUsers who:
 *   - lifecycle_stage = 'at_risk'
 *   - have been at_risk for minDaysInactive+ days (updatedAt <= now - minDaysInactive as a proxy)
 *
 * v0 stand-in: uses `updatedAt` as a proxy for when the stage was last set to at_risk.
 * A future feature may add an explicit `stage_changed_at` column.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';
import { AtRiskWinbackPredicate } from './predicate-types.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export interface ReEngagementMatcherCtx {
  projectId: string;
  predicate: AtRiskWinbackPredicate;
  prisma: PrismaService;
}

export async function reEngagementRule(ctx: ReEngagementMatcherCtx): Promise<RuleMatch[]> {
  const { projectId, predicate, prisma } = ctx;
  const { minDaysInactive } = predicate;

  const cutoff = DateTime.utc().minus({ days: minDaysInactive }).toJSDate();

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'at_risk',
      manuallyDisabled: false,
      suppressTriggersUntil: null,
      updatedAt: { lte: cutoff },
    },
    select: { id: true },
  });

  return users.map((u) => ({
    trackedUserId: u.id,
    ruleName: 'at_risk_winback' satisfies TriggerRule,
  }));
}
