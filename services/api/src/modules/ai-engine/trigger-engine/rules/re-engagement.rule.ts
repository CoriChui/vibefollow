/**
 * ReEngagementRule (at_risk_winback) matcher.
 *
 * Matches TrackedUsers who:
 *   - lifecycle_stage = 'at_risk'
 *   - have been at_risk for 3+ days (updatedAt <= now - 3d as a proxy for stage transition)
 *
 * v0 stand-in: uses `updatedAt` as a proxy for when the stage was last set to at_risk.
 * A future feature may add an explicit `stage_changed_at` column.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

const AT_RISK_MIN_DAYS = 3;

export async function reEngagementRule(
  projectId: string,
  prisma: PrismaService,
): Promise<RuleMatch[]> {
  const cutoff = DateTime.utc().minus({ days: AT_RISK_MIN_DAYS }).toJSDate();

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'at_risk',
      manuallyDisabled: false,
      updatedAt: { lte: cutoff },
    },
    select: { id: true },
  });

  return users.map((u) => ({
    trackedUserId: u.id,
    ruleName: 'at_risk_winback' satisfies TriggerRule,
  }));
}
