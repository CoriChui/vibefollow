/**
 * WelcomeRule matcher.
 *
 * Matches TrackedUsers who have signed up (lifecycle_stage = 'signed_up' or 'trial'),
 * whose earliest `user_signed_up` event occurred within the last `withinHours` hours, and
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

  // The lifecycle service promotes `signed_up → onboarding` on first event
  // (unconditional), so by the time this cron runs hourly almost every recent
  // signup is already at `onboarding`. Gating on signed_up/trial alone meant
  // Welcome could only catch users in the brief window between user-row
  // creation and first event ingest — effectively microseconds in practice.
  //
  // The withinHours predicate is the real temporal bound; lifecycleStage is
  // there only to exclude terminal / dunning / churn states where a Welcome
  // would be inappropriate. Past_due / at_risk / cancelled / churned /
  // unsubscribed are excluded; the do-not-send gate then layers further
  // checks (negative reply, suppression, manual disable, etc.).
  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: { in: ['signed_up', 'onboarding', 'trial', 'activated'] },
      manuallyDisabled: false,
      // Bulk-imported users (CSV / connectors) carry a suppression flag
      // when the founder didn't opt in to firing welcome emails. The
      // flag is cleared automatically on the first real (non-import)
      // event ingest — see IngestService.applyEventCreate.
      suppressTriggersUntil: null,
      events: {
        some: {
          name: 'user_signed_up',
          occurredAt: { gte: cutoff },
        },
      },
      // Re-welcome window: don't send if a welcome already went out
      // within `withinHours * 2` of now. A re-signup flow that fires
      // `user_signed_up` again after a long churn DOES get welcomed
      // again — pre-2026-05-27 the guard had no time bound, so any
      // user who'd ever received a welcome was permanently excluded.
      drafts: {
        none: {
          triggerRule: 'welcome',
          createdAt: {
            gte: DateTime.utc()
              .minus({ hours: withinHours * 2 })
              .toJSDate(),
          },
        },
      },
    },
    select: { id: true },
  });

  return users.map((u) => ({ trackedUserId: u.id, ruleName: 'welcome' satisfies TriggerRule }));
}
