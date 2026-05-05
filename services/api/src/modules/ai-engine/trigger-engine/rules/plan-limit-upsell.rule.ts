/**
 * PlanLimitUpsellRule (plan_limit_upsell) matcher.
 *
 * Fires when a paying user is approaching a plan cap — a high-ROI expansion
 * trigger for usage-based / per-seat SaaS. Default contract:
 *
 *   - The client backend emits a configurable event (default `usage_warning`)
 *     whose `properties.usagePercent` is a number ∈ [0, 100].
 *   - The matcher selects users whose most-recent matching event within
 *     `lookbackHours` carries `usagePercent >= usagePercentThreshold`.
 *   - A draft is suppressed if the same user already received a
 *     `plan_limit_upsell` draft within the last `cooldownDays`.
 *
 * Stage filter is `activated` ∪ `converted` — the rule is intentionally reachable
 * post-conversion, since "you're hitting your seat limit, upgrade?" only makes
 * sense for paying customers.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';
import { PlanLimitUpsellPredicate } from './predicate-types.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export interface PlanLimitUpsellMatcherCtx {
  projectId: string;
  predicate: PlanLimitUpsellPredicate;
  prisma: PrismaService;
}

export async function planLimitUpsellRule(ctx: PlanLimitUpsellMatcherCtx): Promise<RuleMatch[]> {
  const { projectId, predicate, prisma } = ctx;
  const { usageEventName, usagePercentThreshold, lookbackHours, cooldownDays } = predicate;

  const lookbackCutoff = DateTime.utc().minus({ hours: lookbackHours }).toJSDate();
  const cooldownCutoff = DateTime.utc().minus({ days: cooldownDays }).toJSDate();

  // Pull users whose most recent matching event is recent enough AND who
  // haven't been re-engaged via this rule inside the cooldown window. The
  // usagePercent threshold is enforced in JS after the query because Prisma
  // can't compare a JSON property numerically across all DB drivers.
  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: { in: ['activated', 'converted'] },
      manuallyDisabled: false,
      events: {
        some: {
          name: usageEventName,
          occurredAt: { gte: lookbackCutoff },
        },
      },
      drafts: {
        none: {
          triggerRule: 'plan_limit_upsell',
          createdAt: { gte: cooldownCutoff },
        },
      },
    },
    select: {
      id: true,
      events: {
        where: {
          name: usageEventName,
          occurredAt: { gte: lookbackCutoff },
        },
        orderBy: { occurredAt: 'desc' },
        take: 1,
        select: { properties: true },
      },
    },
  });

  return users
    .filter((u) => {
      const properties = (u.events[0]?.properties ?? {}) as Record<string, unknown>;
      const raw = properties.usagePercent;
      const usagePercent = typeof raw === 'number' ? raw : Number(raw);
      return Number.isFinite(usagePercent) && usagePercent >= usagePercentThreshold;
    })
    .map((u) => ({
      trackedUserId: u.id,
      ruleName: 'plan_limit_upsell' satisfies TriggerRule,
    }));
}
