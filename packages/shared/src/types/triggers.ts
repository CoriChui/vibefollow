export const TRIGGER_RULE_KINDS = [
  'welcome',
  'onboarding_stall',
  'activation_nudge',
  'conversion_push',
  'trial_expiring',
  'at_risk_winback',
  'payment_failed',
  'churned_reactivation',
  'custom_segment',
] as const;
export type TriggerRuleKind = (typeof TRIGGER_RULE_KINDS)[number];
