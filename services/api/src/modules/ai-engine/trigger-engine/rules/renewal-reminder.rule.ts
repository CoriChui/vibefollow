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

/**
 * Compute the next renewal moment AT or AFTER `now` from `anchor`,
 * preserving the anchor's day-of-month for monthly plans.
 *
 * Naive `start.plus({months: 1})` drifts earlier for month-end anchors:
 *   Jan 31 + 1mo → Feb 28 → Mar 28 → Apr 28 …
 *
 * The fix is to add `(cycles * step)` once from the original anchor on
 * every iteration, never compounding. Luxon's `plus({months: n})`
 * computes against the ORIGINAL day-of-month and clamps to the end of
 * the target month, so anchor=Jan 31 with n=2 → Mar 31 (correct).
 */
function nextRenewal(anchor: DateTime, interval: 'monthly' | 'yearly', now: DateTime): DateTime {
  const unit = interval === 'yearly' ? 'years' : 'months';
  // First cycle.
  let cycles = 1;
  let candidate = anchor.plus({ [unit]: cycles });
  // Advance until we reach now (or just past it). Recompute from the
  // anchor each iteration to avoid compounding clamps.
  while (candidate < now) {
    cycles += 1;
    candidate = anchor.plus({ [unit]: cycles });
  }
  return candidate;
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
      negativelyRepliedAt: null,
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
      const renewal = nextRenewal(start, u.planInterval as 'monthly' | 'yearly', now);
      return renewal >= now && renewal <= reminderWindowEnd;
    })
    .map((u) => ({
      trackedUserId: u.id,
      ruleName: 'renewal_reminder' satisfies TriggerRule,
    }));
}
