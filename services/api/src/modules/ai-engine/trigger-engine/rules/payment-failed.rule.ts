/**
 * PaymentFailedRule (payment_failed) matcher.
 *
 * Matches TrackedUsers who:
 *   - have a `payment_failed` event in the last eventWindowHours
 *   - have NOT yet received a payment_failed draft (no payment_failed draft in the last eventWindowHours)
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';
import { PaymentFailedPredicate } from './predicate-types.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export interface PaymentFailedMatcherCtx {
  projectId: string;
  predicate: PaymentFailedPredicate;
  prisma: PrismaService;
}

export async function paymentFailedRule(ctx: PaymentFailedMatcherCtx): Promise<RuleMatch[]> {
  const { projectId, predicate, prisma } = ctx;
  const { eventWindowHours, cooldownHours } = predicate;

  const now = DateTime.utc();
  // eventWindowHours = "how recent must the payment_failed event be?"
  const eventCutoff = now.minus({ hours: eventWindowHours }).toJSDate();
  // cooldownHours = "how long between consecutive payment_failed drafts
  // to the same user?" Pre-2026-05-27 these were the same number, so a
  // payment-failed event right after a draft slightly older than the
  // event-window would re-fire immediately. They're now independent.
  const cooldownCutoff = now.minus({ hours: cooldownHours }).toJSDate();

  // Find users with a payment_failed event in the last eventWindowHours.
  const recentPaymentFailedEvents = await prisma.event.findMany({
    where: {
      projectId,
      name: 'payment_failed',
      occurredAt: { gte: eventCutoff },
    },
    select: { trackedUserId: true },
    distinct: ['trackedUserId'],
  });

  if (recentPaymentFailedEvents.length === 0) return [];

  const userIds = recentPaymentFailedEvents.map((e) => e.trackedUserId);

  // Exclude users who already have a payment_failed draft inside the
  // cooldown window (typically wider than the event window).
  const alreadyDrafted = await prisma.draft.findMany({
    where: {
      projectId,
      trackedUserId: { in: userIds },
      triggerRule: 'payment_failed',
      createdAt: { gte: cooldownCutoff },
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
      suppressTriggersUntil: null,
      negativelyRepliedAt: null,
    },
    select: { id: true },
  });

  return eligibleUsers.map((u) => ({
    trackedUserId: u.id,
    ruleName: 'payment_failed' satisfies TriggerRule,
  }));
}
