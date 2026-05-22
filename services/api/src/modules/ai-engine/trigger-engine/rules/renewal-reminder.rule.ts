/**
 * RenewalReminderRule (renewal_reminder) matcher.
 *
 * Fires N days before subscription auto-renewal so the founder can reach out
 * to confirm continued use, surface unused features, or pre-empt a downgrade.
 * Also satisfies FTC + California auto-renewal disclosure expectations
 * (clear advance notice before the renewal charge).
 *
 * The next renewal moment is DERIVED from the denormalized plan state on
 * `TrackedUser` — `planChangedAt` + step(`planInterval`) — rather than read
 * from an opaque event property. Snapshot semantics: ingest writes
 * `planName / planInterval / planMrr / planChangedAt` on every
 * `subscription_changed` event (`ingest.processor.ts`), so the derived
 * renewal moment always reflects the latest known billing state.
 *
 * Stage filter is `activated` ∪ `converted`. Cancelled / past_due / churned
 * users are excluded — their state already implies the renewal won't happen
 * or is being actively recovered through other rules.
 *
 * `planInterval = 'lifetime'` is excluded — no recurring renewal exists.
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
  const reminderWindowEnd = now.plus({ days: daysBefore });
  const cooldownCutoff = now.minus({ days: cooldownDays }).toJSDate();

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: { in: ['activated', 'converted'] },
      manuallyDisabled: false,
      suppressTriggersUntil: null,
      planInterval: { in: ['monthly', 'yearly'] },
      planChangedAt: { not: null },
      drafts: {
        none: {
          triggerRule: 'renewal_reminder',
          createdAt: { gte: cooldownCutoff },
        },
      },
    },
    select: { id: true, planInterval: true, planChangedAt: true },
  });

  return users
    .filter((u) => {
      if (!u.planChangedAt || !u.planInterval) return false;
      const start = DateTime.fromJSDate(u.planChangedAt);
      const step = u.planInterval === 'yearly' ? { years: 1 } : { months: 1 };
      let renewal = start.plus(step);
      // Roll forward in case planChangedAt is multiple cycles old (e.g. a
      // long-running monthly subscriber whose plan hasn't changed in 6 months).
      while (renewal < now) renewal = renewal.plus(step);
      return renewal >= now && renewal <= reminderWindowEnd;
    })
    .map((u) => ({
      trackedUserId: u.id,
      ruleName: 'renewal_reminder' satisfies TriggerRule,
    }));
}
