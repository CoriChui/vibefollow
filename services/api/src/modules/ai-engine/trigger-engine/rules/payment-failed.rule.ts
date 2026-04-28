/**
 * PaymentFailedRule (upsell_ready) matcher.
 *
 * Matches TrackedUsers who:
 *   - have a `payment_failed` event in the last 24 hours
 *   - have NOT yet received a payment_failed draft (no upsell_ready draft in the last 24h)
 *
 * NOTE: This rule maps to the `upsell_ready` TriggerRule enum value (the schema
 * does not have a dedicated payment_failed value; upsell_ready is the closest).
 * The business intent is to catch payment failures and prompt recovery.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

const EVENT_WINDOW_HOURS = 24;

export async function paymentFailedRule(
  projectId: string,
  prisma: PrismaService,
): Promise<RuleMatch[]> {
  const cutoff = DateTime.utc().minus({ hours: EVENT_WINDOW_HOURS }).toJSDate();

  // Find users with a payment_failed event in the last 24h.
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

  // Exclude users who already have an upsell_ready draft in the last 24h.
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
