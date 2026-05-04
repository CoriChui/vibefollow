/**
 * ConversionPushRule (feature_highlight) matcher.
 *
 * Matches TrackedUsers who:
 *   - lifecycle_stage = 'activated'
 *   - on a trial (traits.is_on_trial === true)
 *   - between trialDayMin and trialDayMax of trial (traits.trial_started_at is used to compute trial day)
 *
 * v0 stand-in: trial_started_at and is_on_trial read from TrackedUser.traits (jsonb).
 * A future feature may derive trial state from Event projections.
 *
 * NOTE: This rule maps to the `feature_highlight` TriggerRule enum value (the schema
 * uses feature_highlight for what the plan calls "ConversionPushRule"). The display name
 * and business logic align with conversion push (day 5-10 of trial, upsell signal).
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../../database/prisma.service.js';
import { TriggerRule } from '@ai-revenue-manager/shared';
import { FeatureHighlightPredicate } from './predicate-types.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export interface ConversionPushMatcherCtx {
  projectId: string;
  predicate: FeatureHighlightPredicate;
  prisma: PrismaService;
}

export async function conversionPushRule(ctx: ConversionPushMatcherCtx): Promise<RuleMatch[]> {
  const { projectId, predicate, prisma } = ctx;
  const { trialDayMin, trialDayMax } = predicate;

  const users = await prisma.trackedUser.findMany({
    where: {
      projectId,
      lifecycleStage: 'activated',
      manuallyDisabled: false,
    },
    select: { id: true, traits: true },
  });

  const now = DateTime.utc();

  return users
    .filter((u) => {
      const traits = u.traits as Record<string, unknown>;
      if (!traits.is_on_trial) return false;

      const trialStartedAt =
        typeof traits.trial_started_at === 'string'
          ? DateTime.fromISO(traits.trial_started_at, { zone: 'UTC' })
          : null;

      if (!trialStartedAt || !trialStartedAt.isValid) return false;

      const trialDay = Math.floor(now.diff(trialStartedAt, 'days').days) + 1;
      return trialDay >= trialDayMin && trialDay <= trialDayMax;
    })
    .map((u) => ({ trackedUserId: u.id, ruleName: 'feature_highlight' satisfies TriggerRule }));
}
