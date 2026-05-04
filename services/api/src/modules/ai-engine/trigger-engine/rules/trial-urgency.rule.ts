/**
 * TrialUrgencyRule (trial_expiring) matcher.
 *
 * Matches TrackedUsers whose trial expires within urgencyWindowHours and who have not converted.
 *
 * v0 stand-in: reads traits.trial_ends_at (ISO string) from TrackedUser.traits (jsonb).
 * Condition: trial_ends_at is within (now, now + urgencyWindowHours) AND lifecycle_stage != 'converted'.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';
import { TrialExpiringPredicate } from './predicate-types.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export interface TrialUrgencyMatcherCtx {
  projectId: string;
  predicate: TrialExpiringPredicate;
  prisma: PrismaService;
}

export async function trialUrgencyRule(ctx: TrialUrgencyMatcherCtx): Promise<RuleMatch[]> {
  const { projectId, predicate, prisma } = ctx;
  const { urgencyWindowHours } = predicate;

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      manuallyDisabled: false,
      // Exclude users where a trial nudge no longer makes sense:
      // converted (already paying), cancelled (already left), churned/
      // unsubscribed (terminal). Without this filter, a cancelled user with
      // a stale trial_ends_at trait would still receive a trial-expiring email.
      lifecycleStage: { notIn: ['converted', 'cancelled', 'churned', 'unsubscribed'] },
    },
    select: { id: true, traits: true },
  });

  const now = DateTime.utc();
  const windowEnd = now.plus({ hours: urgencyWindowHours });

  return users
    .filter((u) => {
      const traits = u.traits as Record<string, unknown>;
      const trialEndsAtRaw = traits.trial_ends_at;
      if (typeof trialEndsAtRaw !== 'string') return false;

      const trialEndsAt = DateTime.fromISO(trialEndsAtRaw, { zone: 'UTC' });
      if (!trialEndsAt.isValid) return false;

      // Trial must expire in the future (> now) but within the urgency window.
      return trialEndsAt > now && trialEndsAt <= windowEnd;
    })
    .map((u) => ({ trackedUserId: u.id, ruleName: 'trial_expiring' satisfies TriggerRule }));
}
