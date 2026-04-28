/**
 * Barrel exporting all 8 trigger-rule matchers in priority order.
 *
 * Priority order (highest to lowest):
 *   1. welcome            — user just signed up
 *   2. onboarding_stall   — stuck in onboarding for 48h+
 *   3. activation_nudge   — onboarding, missing one key action, 3d inactive
 *   4. feature_highlight  — activated, trial day 5-10 (conversion push)
 *   5. trial_expiring     — trial ends within 48h, not converted
 *   6. at_risk_winback    — at_risk for 3+ days (re-engagement)
 *   7. upsell_ready       — payment_failed event in last 24h
 *   8. churned_reactivation — churned for 7+ days (win-back)
 */

import { TriggerRule } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../../../database/prisma.service.js';

export interface RuleMatch {
  trackedUserId: string;
  ruleName: TriggerRule;
}

export type RuleMatcher = (projectId: string, prisma: PrismaService) => Promise<RuleMatch[]>;

export interface TriggerRuleEntry {
  name: TriggerRule;
  matcher: RuleMatcher;
}

export { welcomeRule } from './welcome.rule.js';
export { stuckOnboardingRule } from './stuck-onboarding.rule.js';
export { activationNudgeRule } from './activation-nudge.rule.js';
export { conversionPushRule } from './conversion-push.rule.js';
export { trialUrgencyRule } from './trial-urgency.rule.js';
export { reEngagementRule } from './re-engagement.rule.js';
export { paymentFailedRule } from './payment-failed.rule.js';
export { winBackRule } from './win-back.rule.js';

import { welcomeRule } from './welcome.rule.js';
import { stuckOnboardingRule } from './stuck-onboarding.rule.js';
import { activationNudgeRule } from './activation-nudge.rule.js';
import { conversionPushRule } from './conversion-push.rule.js';
import { trialUrgencyRule } from './trial-urgency.rule.js';
import { reEngagementRule } from './re-engagement.rule.js';
import { paymentFailedRule } from './payment-failed.rule.js';
import { winBackRule } from './win-back.rule.js';

export const TRIGGER_RULES: ReadonlyArray<TriggerRuleEntry> = [
  { name: 'welcome', matcher: welcomeRule },
  { name: 'onboarding_stall', matcher: stuckOnboardingRule },
  { name: 'activation_nudge', matcher: activationNudgeRule },
  { name: 'feature_highlight', matcher: conversionPushRule },
  { name: 'trial_expiring', matcher: trialUrgencyRule },
  { name: 'at_risk_winback', matcher: reEngagementRule },
  { name: 'upsell_ready', matcher: paymentFailedRule },
  { name: 'churned_reactivation', matcher: winBackRule },
] as const;
