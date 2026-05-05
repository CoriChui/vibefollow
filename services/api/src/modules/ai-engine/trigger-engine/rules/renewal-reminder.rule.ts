/**
 * RenewalReminderRule (renewal_reminder) matcher.
 *
 * Fires N days before subscription auto-renewal so the founder can reach out
 * to confirm continued use, surface unused features, or pre-empt a downgrade.
 * Also satisfies FTC + California auto-renewal disclosure expectations
 * (clear advance notice before the renewal charge).
 *
 * Contract:
 *   - The client backend reports `subscription_changed` events whose
 *     `properties.renewal_at` is an ISO timestamp pointing at the next
 *     auto-renewal moment.
 *   - The matcher selects users whose most recent such event has a
 *     `renewal_at` that falls within `daysBefore` days from now.
 *   - A draft is suppressed if the same user already received a
 *     `renewal_reminder` draft within `cooldownDays`.
 *
 * Stage filter is `activated` ∪ `converted`. Cancelled / past_due / churned
 * users are excluded — their state already implies the renewal won't happen
 * or is being actively recovered through other rules (payment_failed,
 * churned_reactivation).
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';
import { RenewalReminderPredicate } from './predicate-types.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export interface RenewalReminderMatcherCtx {
  projectId: string;
  predicate: RenewalReminderPredicate;
  prisma: PrismaService;
}

export async function renewalReminderRule(ctx: RenewalReminderMatcherCtx): Promise<RuleMatch[]> {
  const { projectId, predicate, prisma } = ctx;
  const { daysBefore, cooldownDays } = predicate;

  const now = DateTime.utc();
  const reminderWindowEnd = now.plus({ days: daysBefore }).toJSDate();
  const cooldownCutoff = now.minus({ days: cooldownDays }).toJSDate();

  // Pull users with a recent subscription_changed event AND who haven't
  // received a renewal_reminder draft inside the cooldown window. The
  // renewal_at property is checked in JS — Prisma can't compare a JSON
  // ISO-string to a JS Date directly across drivers.
  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: { in: ['activated', 'converted'] },
      manuallyDisabled: false,
      events: {
        some: { name: 'subscription_changed' },
      },
      drafts: {
        none: {
          triggerRule: 'renewal_reminder',
          createdAt: { gte: cooldownCutoff },
        },
      },
    },
    select: {
      id: true,
      events: {
        where: { name: 'subscription_changed' },
        orderBy: { occurredAt: 'desc' },
        take: 1,
        select: { properties: true },
      },
    },
  });

  const nowMs = now.toMillis();
  const windowEndMs = reminderWindowEnd.getTime();

  return users
    .filter((u) => {
      const properties = (u.events[0]?.properties ?? {}) as Record<string, unknown>;
      const raw = properties.renewal_at;
      if (typeof raw !== 'string') return false;
      const renewal = DateTime.fromISO(raw, { zone: 'UTC' });
      if (!renewal.isValid) return false;
      const renewalMs = renewal.toMillis();
      // Inside the window: renewal is in the future (or right now) but no
      // further than `daysBefore` days out. Past-renewal events are ignored.
      return renewalMs >= nowMs && renewalMs <= windowEndMs;
    })
    .map((u) => ({
      trackedUserId: u.id,
      ruleName: 'renewal_reminder' satisfies TriggerRule,
    }));
}
