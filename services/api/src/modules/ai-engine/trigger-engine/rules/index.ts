/**
 * Barrel exporting all 10 standard trigger-rule matchers and the
 * STANDARD_RULE_MATCHERS registry.
 *
 * Priority order (highest to lowest) — reflected in STANDARD_RULE_PRIORITY_ORDER:
 *   1.  welcome              — user just signed up
 *   2.  onboarding_stall     — stuck in onboarding for 48h+
 *   3.  activation_nudge     — onboarding, missing one key action, 3d inactive
 *   4.  conversion_push      — activated, trial day 5-10 (mid-trial conversion push)
 *   5.  trial_expiring       — trial ends within 48h, not converted
 *   6.  at_risk_winback      — at_risk for 3+ days (re-engagement)
 *   7.  payment_failed       — payment_failed event in last 24h (dunning)
 *   8.  churned_reactivation — churned for 7+ days (win-back)
 *   9.  plan_limit_upsell    — paying user hit usage cap (expansion)
 *   10. renewal_reminder     — paying user's renewal is N days out
 *
 * Matchers read thresholds from a typed predicate object stored in
 * TriggerRuleConfig.predicateJson.
 */

import { TriggerRuleKind } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../../../database/prisma.service.js';
import { StandardPredicate } from './predicate-types.js';

export { defaultPredicateFor } from './predicate-types.js';
export type { StandardPredicate } from './predicate-types.js';
export { defaultCadenceFor, defaultSequenceNameFor } from './default-cadences.js';
export type { DefaultCadenceStep } from './default-cadences.js';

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
export { planLimitUpsellRule } from './plan-limit-upsell.rule.js';
export { renewalReminderRule } from './renewal-reminder.rule.js';
export { customSegmentMatcher } from './custom-segment.rule.js';

import { welcomeRule } from './welcome.rule.js';
import { stuckOnboardingRule } from './stuck-onboarding.rule.js';
import { activationNudgeRule } from './activation-nudge.rule.js';
import { conversionPushRule } from './conversion-push.rule.js';
import { trialUrgencyRule } from './trial-urgency.rule.js';
import { reEngagementRule } from './re-engagement.rule.js';
import { paymentFailedRule } from './payment-failed.rule.js';
import { winBackRule } from './win-back.rule.js';
import { planLimitUpsellRule } from './plan-limit-upsell.rule.js';
import { renewalReminderRule } from './renewal-reminder.rule.js';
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
  conversion_push: (ctx) =>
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
  payment_failed: (ctx) =>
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
  plan_limit_upsell: (ctx) =>
    planLimitUpsellRule({
      projectId: ctx.projectId,
      predicate: ctx.predicate as never,
      prisma: ctx.prisma,
    }),
  renewal_reminder: (ctx) =>
    renewalReminderRule({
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
  'conversion_push',
  'trial_expiring',
  'at_risk_winback',
  'payment_failed',
  'churned_reactivation',
  'plan_limit_upsell',
  'renewal_reminder',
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
