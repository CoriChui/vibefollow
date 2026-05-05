export const TRIGGER_RULE_KINDS = [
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
  'custom_segment',
] as const;
export type TriggerRuleKind = (typeof TRIGGER_RULE_KINDS)[number];
