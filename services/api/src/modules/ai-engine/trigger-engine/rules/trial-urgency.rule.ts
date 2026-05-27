/**
 * TrialUrgencyRule (trial_expiring) matcher.
 *
 * Matches TrackedUsers currently in the `trial` lifecycle stage whose trial
 * expires within `urgencyWindowHours`. The trial-end timestamp is derived
 * from the most recent `trial_started` event's `properties.trialDays` —
 * the canonical SDK contract (`users.trialStarted(userId, { trialDays })`).
 *
 * Why event-derived rather than a `traits.trial_ends_at` stand-in: no part
 * of the SDK contract or ingest pipeline writes a `trial_ends_at` trait, so
 * the legacy trait read fired zero times in production. Deriving from the
 * event stream uses signals the SDK and lifecycle service already trust.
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
  const { urgencyWindowHours, cooldownHours } = predicate;

  // Cooldown decoupled from the urgency window (default 96h ≈ 2×
  // urgencyWindowHours) so a user whose trial extends doesn't get
  // re-pinged immediately as the rule re-qualifies.
  const cooldownStart = DateTime.utc().minus({ hours: cooldownHours }).toJSDate();

  // Pull `trial`-stage users with at least one `trial_started` event, plus
  // the most recent such event so we can derive trial_ends_at = occurredAt + trialDays.
  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      manuallyDisabled: false,
      suppressTriggersUntil: null,
      lifecycleStage: 'trial',
      negativelyRepliedAt: null,
      events: { some: { name: 'trial_started' } },
      // Don't re-emit if we already sent a trial_expiring draft inside
      // the cooldown window — fixes the hourly re-emit bug.
      drafts: {
        none: {
          triggerRule: 'trial_expiring',
          createdAt: { gte: cooldownStart },
        },
      },
    },
    select: {
      id: true,
      events: {
        where: { name: 'trial_started' },
        orderBy: { occurredAt: 'desc' },
        take: 1,
        select: { occurredAt: true, properties: true },
      },
    },
  });

  const now = DateTime.utc();
  const windowEnd = now.plus({ hours: urgencyWindowHours });

  return users
    .filter((u) => {
      const ev = u.events[0];
      if (!ev) return false;
      const props = (ev.properties ?? {}) as Record<string, unknown>;
      const trialDays = typeof props.trialDays === 'number' ? props.trialDays : null;
      if (trialDays === null) return false;
      const trialEndsAt = DateTime.fromJSDate(ev.occurredAt).plus({ days: trialDays });
      // Trial must expire in the future but within the urgency window.
      return trialEndsAt > now && trialEndsAt <= windowEnd;
    })
    .map((u) => ({ trackedUserId: u.id, ruleName: 'trial_expiring' satisfies TriggerRule }));
}
