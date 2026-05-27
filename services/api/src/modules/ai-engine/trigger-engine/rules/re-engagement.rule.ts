/**
 * ReEngagementRule (at_risk_winback) matcher.
 *
 * Matches TrackedUsers who:
 *   - lifecycle_stage = 'at_risk'
 *   - have been at_risk for ≥ minDaysInactive days (anchor: stageEnteredAt)
 *
 * Cooldown via the standard drafts.none guard so the hourly cron does
 * not re-emit the same user every tick once they qualify.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';
import { AtRiskWinbackPredicate } from './predicate-types.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export interface ReEngagementMatcherCtx {
  projectId: string;
  predicate: AtRiskWinbackPredicate;
  prisma: PrismaService;
}

export async function reEngagementRule(ctx: ReEngagementMatcherCtx): Promise<RuleMatch[]> {
  const { projectId, predicate, prisma } = ctx;
  const { minDaysInactive, cooldownDays } = predicate;

  const now = DateTime.utc();
  const cutoff = now.minus({ days: minDaysInactive }).toJSDate();
  // Cooldown is independent of `minDaysInactive` (default 14d). A
  // winback campaign deserves breathing room before retrying.
  const cooldownStart = now.minus({ days: cooldownDays }).toJSDate();

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'at_risk',
      manuallyDisabled: false,
      suppressTriggersUntil: null,
      negativelyRepliedAt: null,
      // stageEnteredAt is the wall-clock of the most recent transition
      // INTO `at_risk`. Pre-2026-05-27 this rule used `updatedAt`,
      // which got refreshed by any row write (engagement-score
      // recompute on event ingest, traits update, lastEventAt) — the
      // proxy never held the cutoff for an actively-pinged user, so
      // the rule silently never fired in production.
      stageEnteredAt: { lte: cutoff },
      drafts: {
        none: {
          triggerRule: 'at_risk_winback',
          createdAt: { gte: cooldownStart },
        },
      },
    },
    select: { id: true },
  });

  return users.map((u) => ({
    trackedUserId: u.id,
    ruleName: 'at_risk_winback' satisfies TriggerRule,
  }));
}
