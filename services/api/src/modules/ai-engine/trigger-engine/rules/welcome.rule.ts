/**
 * WelcomeRule matcher.
 *
 * Matches TrackedUsers who have signed up (lifecycle_stage = 'signed_up')
 * and have NOT yet received a welcome draft.
 */

import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export async function welcomeRule(projectId: string, prisma: PrismaService): Promise<RuleMatch[]> {
  // Find new users (signed_up OR trial — products that fire trial_started near
  // signup transition users into 'trial' before this hourly cron runs, so
  // gating on 'signed_up' alone would skip welcome emails for trial signups).
  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: { in: ['signed_up', 'trial'] },
      manuallyDisabled: false,
      drafts: {
        none: {
          triggerRule: 'welcome',
        },
      },
    },
    select: { id: true },
  });

  return users.map((u) => ({ trackedUserId: u.id, ruleName: 'welcome' satisfies TriggerRule }));
}
