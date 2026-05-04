/**
 * ActivationNudgeRule (activation_nudge) matcher.
 *
 * Matches TrackedUsers who:
 *   - lifecycle_stage = 'onboarding'
 *   - missing one or more configured key actions (v0: key_actions_done >= 1 but < total key actions)
 *   - last_event_at <= now - inactiveDays (inactiveDays+ days since last activity)
 *
 * v0 stand-in: `key_actions_done` from traits. A future feature derives this from
 * the Event + KeyAction tables. `total_key_actions` is read from traits.total_key_actions;
 * if absent, defaults to the project's KeyAction count.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';
import { ActivationNudgePredicate } from './predicate-types.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export interface ActivationNudgeMatcherCtx {
  projectId: string;
  predicate: ActivationNudgePredicate;
  prisma: PrismaService;
}

export async function activationNudgeRule(ctx: ActivationNudgeMatcherCtx): Promise<RuleMatch[]> {
  const { projectId, predicate, prisma } = ctx;
  const { inactiveDays } = predicate;

  const inactivityCutoff = DateTime.utc().minus({ days: inactiveDays }).toJSDate();

  // Fetch total key actions for the project to compute "missing one".
  const totalKeyActions = await prisma.keyAction.count({ where: { projectId } });

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'onboarding',
      manuallyDisabled: false,
      lastEventAt: { lte: inactivityCutoff },
    },
    select: { id: true, traits: true },
  });

  return users
    .filter((u) => {
      const traits = u.traits as Record<string, unknown>;
      const keyActionsDone =
        typeof traits.key_actions_done === 'number' ? traits.key_actions_done : 0;
      // "Missing one configured key action" = completed at least 1 but not all.
      // If project has no key actions configured, rule does not apply.
      if (totalKeyActions === 0) return false;
      return keyActionsDone >= 1 && keyActionsDone < totalKeyActions;
    })
    .map((u) => ({ trackedUserId: u.id, ruleName: 'activation_nudge' satisfies TriggerRule }));
}
