/**
 * WelcomeRule matcher.
 *
 * Matches TrackedUsers who have signed up (lifecycle_stage = 'signed_up' or 'trial'),
 * whose earliest `signup` event occurred within the last `withinHours` hours, and
 * have NOT yet received a welcome draft.
 *
 * Predicate fields:
 *   withinHours — temporal upper bound on the signup event's occurredAt. Default 24.
 *                 Without this bound, Welcome would fire for any signed_up/trial
 *                 user regardless of how long ago they signed up.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';
import { WelcomePredicate } from './predicate-types.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export interface WelcomeMatcherCtx {
  projectId: string;
  predicate: WelcomePredicate;
  prisma: PrismaService;
}

export async function welcomeRule(ctx: WelcomeMatcherCtx): Promise<RuleMatch[]> {
  const { projectId, predicate, prisma } = ctx;
  const { withinHours } = predicate;

  const cutoff = DateTime.utc().minus({ hours: withinHours }).toJSDate();

  // Find new users (signed_up OR trial — products that fire trial_started near
  // signup transition users into 'trial' before this hourly cron runs, so
  // gating on 'signed_up' alone would skip welcome emails for trial signups).
  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: { in: ['signed_up', 'trial'] },
      manuallyDisabled: false,
      events: {
        some: {
          name: 'signup',
          occurredAt: { gte: cutoff },
        },
      },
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
