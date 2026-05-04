/**
 * PaymentFailedRule (upsell_ready) matcher.
 *
 * Matches TrackedUsers who:
 *   - have a `payment_failed` event in the last eventWindowHours
 *   - have NOT yet received a payment_failed draft (no upsell_ready draft in the last eventWindowHours)
 *
 * NOTE: This rule maps to the `upsell_ready` TriggerRule enum value (the schema
 * does not have a dedicated payment_failed value; upsell_ready is the closest).
 * The business intent is to catch payment failures and prompt recovery.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';
import { UpsellReadyPredicate } from './predicate-types.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export interface PaymentFailedMatcherCtx {
  projectId: string;
  predicate: UpsellReadyPredicate;
  prisma: PrismaService;
}

export async function paymentFailedRule(ctx: PaymentFailedMatcherCtx): Promise<RuleMatch[]> {
  const { projectId, predicate, prisma } = ctx;
  const { eventWindowHours } = predicate;

  const cutoff = DateTime.utc().minus({ hours: eventWindowHours }).toJSDate();

  // Find users with a payment_failed event in the last eventWindowHours.
  const recentPaymentFailedEvents = await prisma.event.findMany({
    where: {
      projectId,
      name: 'payment_failed',
      occurredAt: { gte: cutoff },
    },
    select: { trackedUserId: true },
    distinct: ['trackedUserId'],
  });

  if (recentPaymentFailedEvents.length === 0) return [];

  const userIds = recentPaymentFailedEvents.map((e) => e.trackedUserId);

  // Exclude users who already have an upsell_ready draft in the last eventWindowHours.
  const alreadyDrafted = await prisma.draft.findMany({
    where: {
      trackedUserId: { in: userIds },
      triggerRule: 'upsell_ready',
      createdAt: { gte: cutoff },
    },
    select: { trackedUserId: true },
    distinct: ['trackedUserId'],
  });

  const alreadyDraftedSet = new Set(alreadyDrafted.map((d) => d.trackedUserId));

  // Also check manuallyDisabled.
  const eligibleUsers = await prisma.trackedUser.findMany({
    where: {
      id: { in: userIds.filter((id) => !alreadyDraftedSet.has(id)) },
      projectId,
      manuallyDisabled: false,
    },
    select: { id: true },
  });

  return eligibleUsers.map((u) => ({
    trackedUserId: u.id,
    ruleName: 'upsell_ready' satisfies TriggerRule,
  }));
}
