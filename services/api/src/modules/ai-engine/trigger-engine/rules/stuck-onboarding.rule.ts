/**
 * StuckOnboardingRule (onboarding_stall) matcher.
 *
 * Matches TrackedUsers who:
 *   - lifecycle_stage = 'onboarding'
 *   - signed up >= 48h ago (createdAt <= now - 48h)
 *   - key_actions_done < 2 (v0: read from traits.key_actions_done; defaults to 0 if absent)
 *
 * v0 stand-in: `key_actions_done` is expected in `TrackedUser.traits` as a numeric field.
 * A future feature may derive this from the Event + KeyAction tables directly.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

const MIN_STALL_HOURS = 48;
const KEY_ACTIONS_THRESHOLD = 2;

export async function stuckOnboardingRule(
  projectId: string,
  prisma: PrismaService,
): Promise<RuleMatch[]> {
  const cutoff = DateTime.utc().minus({ hours: MIN_STALL_HOURS }).toJSDate();

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'onboarding',
      manuallyDisabled: false,
      createdAt: { lte: cutoff },
    },
    select: { id: true, traits: true },
  });

  return users
    .filter((u) => {
      const traits = u.traits as Record<string, unknown>;
      const keyActionsDone =
        typeof traits.key_actions_done === 'number' ? traits.key_actions_done : 0;
      return keyActionsDone < KEY_ACTIONS_THRESHOLD;
    })
    .map((u) => ({ trackedUserId: u.id, ruleName: 'onboarding_stall' satisfies TriggerRule }));
}
