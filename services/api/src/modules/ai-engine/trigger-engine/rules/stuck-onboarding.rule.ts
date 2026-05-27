/**
 * StuckOnboardingRule (onboarding_stall) matcher.
 *
 * Matches TrackedUsers who:
 *   - lifecycle_stage = 'onboarding'
 *   - earliest `user_signed_up` event occurred >= minStallHours ago
 *   - have completed fewer than `maxKeyActions` configured KeyActions, counted
 *     from the canonical Event stream (not a trait stand-in)
 *
 * Why event-based, not TrackedUser.createdAt: row insertion time reflects when
 * the user record was created in our DB, which is "today" for any backfilled or
 * migrated cohort. The user_signed_up event's occurredAt is the real-world signup
 * time supplied by the client.
 *
 * Why event-counted KeyActions, not `traits.key_actions_done`: no production
 * code path ever writes that trait, so the legacy stand-in caused the rule to
 * fire zero times for SDK customers. Counting from `Event` + `KeyAction.eventNames`
 * mirrors what the lifecycle service does and uses signals the SDK + ingest
 * pipeline already populate.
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
  const { minStallHours, maxKeyActions, cooldownHours } = predicate;

  const now = DateTime.utc();
  const cutoff = now.minus({ hours: minStallHours }).toJSDate();
  // Cooldown is independent of the stall window (default 96h ≈ 2×
  // minStallHours) so a user briefly above-then-back-below the
  // threshold doesn't re-fire.
  const cooldownStart = now.minus({ hours: cooldownHours }).toJSDate();

  const keyActions = await prisma.keyAction.findMany({
    where: { projectId },
    select: { name: true, eventNames: true, requiredCount: true },
  });

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'onboarding',
      manuallyDisabled: false,
      suppressTriggersUntil: null,
      negativelyRepliedAt: null,
      events: {
        some: {
          name: 'user_signed_up',
          occurredAt: { lte: cutoff },
        },
      },
      drafts: {
        none: {
          triggerRule: 'onboarding_stall',
          createdAt: { gte: cooldownStart },
        },
      },
    },
    select: { id: true },
  });
  if (users.length === 0) return [];

  // Projects without KeyActions can't have any "partial completion" count —
  // every user reads as 0 done, which always satisfies `< maxKeyActions`. The
  // intent is preserved: stuck users in projects that haven't configured
  // KeyActions yet are still eligible to be nudged.
  if (keyActions.length === 0) {
    return users.map((u) => ({
      trackedUserId: u.id,
      ruleName: 'onboarding_stall' satisfies TriggerRule,
    }));
  }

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

  return users
    .filter((u) => {
      const userCounts = countByUserAndName.get(u.id) ?? new Map<string, number>();
      const done = keyActions.filter(
        (ka) => ka.eventNames.reduce((s, n) => s + (userCounts.get(n) ?? 0), 0) >= ka.requiredCount,
      ).length;
      return done < maxKeyActions;
    })
    .map((u) => ({ trackedUserId: u.id, ruleName: 'onboarding_stall' satisfies TriggerRule }));
}
