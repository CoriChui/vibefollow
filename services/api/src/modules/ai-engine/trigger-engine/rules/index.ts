/**
 * Barrel exporting all 8 trigger-rule matchers and the STANDARD_RULE_MATCHERS registry.
 *
 * Priority order (highest to lowest) — reflected in STANDARD_RULE_PRIORITIES:
 *   1. welcome            — user just signed up
 *   2. onboarding_stall   — stuck in onboarding for 48h+
 *   3. activation_nudge   — onboarding, missing one key action, 3d inactive
 *   4. feature_highlight  — activated, trial day 5-10 (conversion push)
 *   5. trial_expiring     — trial ends within 48h, not converted
 *   6. at_risk_winback    — at_risk for 3+ days (re-engagement)
 *   7. upsell_ready       — payment_failed event in last 24h
 *   8. churned_reactivation — churned for 7+ days (win-back)
 *
 * Stage A: matchers now read thresholds from a typed predicate object instead of
 * hardcoded constants. The predicate comes from TriggerRuleConfig.predicateJson.
 */

import { TriggerRuleKind } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../../../database/prisma.service.js';
import { StandardPredicate } from './predicate-types.js';

export { defaultPredicateFor } from './predicate-types.js';
export type { StandardPredicate } from './predicate-types.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: string;
}

/** Context passed to every standard matcher. */
export interface StandardMatcherCtx {
  projectId: string;
  /** Typed predicate deserialized from TriggerRuleConfig.predicateJson. */
  predicate: StandardPredicate['predicate'];
  prisma: PrismaService;
}

/** Signature for all standard matchers after Stage A. */
export type StandardMatcher = (ctx: StandardMatcherCtx) => Promise<RuleMatch[]>;

// ---------------------------------------------------------------------------
// Re-export individual matchers (for direct use if needed)
// ---------------------------------------------------------------------------

export { welcomeRule } from './welcome.rule.js';
export { stuckOnboardingRule } from './stuck-onboarding.rule.js';
export { activationNudgeRule } from './activation-nudge.rule.js';
export { conversionPushRule } from './conversion-push.rule.js';
export { trialUrgencyRule } from './trial-urgency.rule.js';
export { reEngagementRule } from './re-engagement.rule.js';
export { paymentFailedRule } from './payment-failed.rule.js';
export { winBackRule } from './win-back.rule.js';
export { customSegmentMatcher } from './custom-segment.rule.js';

import { welcomeRule } from './welcome.rule.js';
import { stuckOnboardingRule } from './stuck-onboarding.rule.js';
import { activationNudgeRule } from './activation-nudge.rule.js';
import { conversionPushRule } from './conversion-push.rule.js';
import { trialUrgencyRule } from './trial-urgency.rule.js';
import { reEngagementRule } from './re-engagement.rule.js';
import { paymentFailedRule } from './payment-failed.rule.js';
import { winBackRule } from './win-back.rule.js';
import { customSegmentMatcher } from './custom-segment.rule.js';

// ---------------------------------------------------------------------------
// STANDARD_RULE_MATCHERS — keyed by TriggerRuleKind, includes custom_segment
// ---------------------------------------------------------------------------

export const STANDARD_RULE_MATCHERS: Record<TriggerRuleKind, StandardMatcher> = {
  welcome: (ctx) =>
    welcomeRule({
      projectId: ctx.projectId,
      predicate: ctx.predicate as never,
      prisma: ctx.prisma,
    }),
  onboarding_stall: (ctx) =>
    stuckOnboardingRule({
      projectId: ctx.projectId,
      predicate: ctx.predicate as never,
      prisma: ctx.prisma,
    }),
  activation_nudge: (ctx) =>
    activationNudgeRule({
      projectId: ctx.projectId,
      predicate: ctx.predicate as never,
      prisma: ctx.prisma,
    }),
  feature_highlight: (ctx) =>
    conversionPushRule({
      projectId: ctx.projectId,
      predicate: ctx.predicate as never,
      prisma: ctx.prisma,
    }),
  trial_expiring: (ctx) =>
    trialUrgencyRule({
      projectId: ctx.projectId,
      predicate: ctx.predicate as never,
      prisma: ctx.prisma,
    }),
  at_risk_winback: (ctx) =>
    reEngagementRule({
      projectId: ctx.projectId,
      predicate: ctx.predicate as never,
      prisma: ctx.prisma,
    }),
  upsell_ready: (ctx) =>
    paymentFailedRule({
      projectId: ctx.projectId,
      predicate: ctx.predicate as never,
      prisma: ctx.prisma,
    }),
  churned_reactivation: (ctx) =>
    winBackRule({
      projectId: ctx.projectId,
      predicate: ctx.predicate as never,
      prisma: ctx.prisma,
    }),
  custom_segment: (ctx) => customSegmentMatcher(ctx),
};

/** Priority order for seeding — index 0 = priority 1 (highest). */
export const STANDARD_RULE_PRIORITY_ORDER: ReadonlyArray<
  Exclude<TriggerRuleKind, 'custom_segment'>
> = [
  'welcome',
  'onboarding_stall',
  'activation_nudge',
  'feature_highlight',
  'trial_expiring',
  'at_risk_winback',
  'upsell_ready',
  'churned_reactivation',
] as const;

// ---------------------------------------------------------------------------
// Legacy export — kept for the existing trigger.evaluator.spec.ts mock target.
// The evaluator no longer reads from this; TriggerEvaluator now queries
// TriggerRuleConfig rows instead. Remove in Stage B cleanup.
// ---------------------------------------------------------------------------

/** @deprecated Evaluator now reads from TriggerRuleConfig. Only kept for test mocking. */
export interface TriggerRuleEntry {
  name: string;
  matcher: StandardMatcher;
}

/** @deprecated See STANDARD_RULE_MATCHERS and TriggerEvaluator. */
export const TRIGGER_RULES: ReadonlyArray<TriggerRuleEntry> = STANDARD_RULE_PRIORITY_ORDER.map(
  (kind) => ({
    name: kind,
    matcher: STANDARD_RULE_MATCHERS[kind],
  }),
);
