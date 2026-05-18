/**
 * StuckOnboardingRule (onboarding_stall) matcher.
 *
 * Matches TrackedUsers who:
 *   - lifecycle_stage = 'onboarding'
 *   - earliest `user_signed_up` event occurred >= minStallHours ago
 *   - key_actions_done < maxKeyActions (v0: read from traits.key_actions_done; defaults to 0 if absent)
 *
 * Why event-based, not TrackedUser.createdAt: row insertion time reflects when
 * the user record was created in our DB, which is "today" for any backfilled or
 * migrated cohort. The user_signed_up event's occurredAt is the real-world signup time
 * supplied by the client.
 *
 * v0 stand-in: `key_actions_done` is expected in `TrackedUser.traits` as a numeric field.
 * A future feature may derive this from the Event + KeyAction tables directly.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';
import { OnboardingStallPredicate } from './predicate-types.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export interface StuckOnboardingMatcherCtx {
  projectId: string;
  predicate: OnboardingStallPredicate;
  prisma: PrismaService;
}

export async function stuckOnboardingRule(ctx: StuckOnboardingMatcherCtx): Promise<RuleMatch[]> {
  const { projectId, predicate, prisma } = ctx;
  const { minStallHours, maxKeyActions } = predicate;

  const cutoff = DateTime.utc().minus({ hours: minStallHours }).toJSDate();

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'onboarding',
      manuallyDisabled: false,
      events: {
        some: {
          name: 'user_signed_up',
          occurredAt: { lte: cutoff },
        },
      },
    },
    select: { id: true, traits: true },
  });

  return users
    .filter((u) => {
      const traits = u.traits as Record<string, unknown>;
      const keyActionsDone =
        typeof traits.key_actions_done === 'number' ? traits.key_actions_done : 0;
      return keyActionsDone < maxKeyActions;
    })
    .map((u) => ({ trackedUserId: u.id, ruleName: 'onboarding_stall' satisfies TriggerRule }));
}
