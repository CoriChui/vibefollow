/**
 * ActivationNudgeRule (activation_nudge) matcher.
 *
 * Matches TrackedUsers who:
 *   - lifecycle_stage = 'onboarding'
 *   - have completed at least 1 KeyAction but not all of them
 *   - have been inactive for >= inactiveDays
 *
 * Mirrors the event-counting approach the lifecycle service already uses
 * for stage transitions: count `Event` rows per `KeyAction.eventNames`
 * group, count satisfied KeyActions, gate on the (1, total) window. This
 * replaces a legacy `traits.key_actions_done` stand-in that no production
 * code path ever wrote — the rule fired zero times for SDK customers.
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
  const { inactiveDays, maxKeyActions } = predicate;

  const now = DateTime.utc();
  const inactivityCutoff = now.minus({ days: inactiveDays }).toJSDate();
  // Cooldown: only nudge once per inactivity window. Otherwise the
  // hourly cron re-emits the same user every tick.
  const cooldownStart = now.minus({ days: inactiveDays }).toJSDate();

  const keyActions = await prisma.keyAction.findMany({
    where: { projectId },
    select: { name: true, eventNames: true, requiredCount: true },
  });
  // A project with no configured KeyActions has no "in-between" cohort — every
  // user is either at 0/0 or activated by the lifecycle service's fallback
  // heuristic. Nothing to nudge.
  if (keyActions.length === 0) return [];

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'onboarding',
      manuallyDisabled: false,
      suppressTriggersUntil: null,
      lastEventAt: { lte: inactivityCutoff },
      drafts: {
        none: {
          triggerRule: 'activation_nudge',
          createdAt: { gte: cooldownStart },
        },
      },
    },
    select: { id: true },
  });
  if (users.length === 0) return [];

  const counts = await prisma.event.groupBy({
    by: ['trackedUserId', 'name'],
    where: { trackedUserId: { in: users.map((u) => u.id) } },
    _count: { _all: true },
  });
  const countByUserAndName = new Map<string, Map<string, number>>();
  for (const row of counts) {
    let inner = countByUserAndName.get(row.trackedUserId);
    if (!inner) {
      inner = new Map();
      countByUserAndName.set(row.trackedUserId, inner);
    }
    inner.set(row.name, row._count._all);
  }

  // Effective upper bound: never nudge a user one step away from full
  // activation (that's `stuck_onboarding`'s job). Clamp maxKeyActions
  // to `keyActions.length - 1`.
  const effectiveMax = Math.min(maxKeyActions, keyActions.length - 1);

  return users
    .filter((u) => {
      const userCounts = countByUserAndName.get(u.id) ?? new Map<string, number>();
      const done = keyActions.filter(
        (ka) => ka.eventNames.reduce((s, n) => s + (userCounts.get(n) ?? 0), 0) >= ka.requiredCount,
      ).length;
      // Nudge users who've made some progress but stalled before the
      // `maxKeyActions` mark. Users above that threshold are doing
      // fine on their own; users at zero are handled by
      // `stuck_onboarding`.
      return done >= 1 && done <= effectiveMax;
    })
    .map((u) => ({ trackedUserId: u.id, ruleName: 'activation_nudge' satisfies TriggerRule }));
}
