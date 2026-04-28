/**
 * WinBackRule (churned_reactivation) matcher.
 *
 * Matches TrackedUsers who:
 *   - lifecycle_stage = 'churned'
 *   - have been churned for 7+ days (updatedAt <= now - 7d as a proxy for stage transition)
 *
 * v0 stand-in: uses `updatedAt` as a proxy for when the stage was last set to churned.
 * A future feature may add an explicit `stage_changed_at` column.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

const CHURNED_MIN_DAYS = 7;

export async function winBackRule(projectId: string, prisma: PrismaService): Promise<RuleMatch[]> {
  const cutoff = DateTime.utc().minus({ days: CHURNED_MIN_DAYS }).toJSDate();

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'churned',
      manuallyDisabled: false,
      updatedAt: { lte: cutoff },
    },
    select: { id: true },
  });

  return users.map((u) => ({
    trackedUserId: u.id,
    ruleName: 'churned_reactivation' satisfies TriggerRule,
  }));
}
