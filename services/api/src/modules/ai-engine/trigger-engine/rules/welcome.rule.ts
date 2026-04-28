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
  // Find users at signed_up stage who have no existing welcome draft.
  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'signed_up',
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
