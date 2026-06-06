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
  const { withinHours, cooldownDays } = predicate;

  const now = DateTime.utc();
  const cutoff = now.minus({ hours: withinHours }).toJSDate();
  // Absolute cooldown — decoupled from `withinHours` so a founder
  // lowering the matching window can't briefly re-eligibilise an
  // already-welcomed user.
  const cooldownStart = now.minus({ days: cooldownDays }).toJSDate();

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
      // ALL-trigger suppression watermark (SDK historical backfill). Cleared
      // automatically on the first real (non-import) event ingest — see
      // IngestService.applyEventCreate.
      suppressTriggersUntil: null,
      // Welcome-ONLY suppression: CSV-imported contacts (fire_welcome_emails=
      // false) are nurtured by every other lifecycle rule but never welcomed.
      // This is the ONLY matcher that honours this flag.
      welcomeSuppressed: false,
      events: {
        some: {
          name: 'user_signed_up',
          occurredAt: { gte: cutoff },
        },
      },
      // Absolute re-welcome cooldown. Decoupled from `withinHours` so
      // a founder lowering the matching window can't briefly re-
      // eligibilise an already-welcomed user. Re-signup flows after a
      // long absence (> cooldownDays) do receive a fresh welcome.
      drafts: {
        none: {
          triggerRule: 'welcome',
          createdAt: { gte: cooldownStart },
        },
      },
      // Matcher contract symmetry: custom-segment cohorts filter out
      // negatively-replied users via the DSL compiler; standard
      // matchers used to leave it to the downstream do-not-send gate
      // (wasted recompute every tick). Filter at the matcher.
      negativelyRepliedAt: null,
    },
    select: { id: true },
  });

  return users.map((u) => ({ trackedUserId: u.id, ruleName: 'welcome' satisfies TriggerRule }));
}
