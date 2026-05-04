export const TRIGGER_RULE_KINDS = [
  'welcome',
  'onboarding_stall',
  'activation_nudge',
  'feature_highlight',
  'trial_expiring',
  'at_risk_winback',
  'upsell_ready',
  'churned_reactivation',
  'custom_segment',
] as const;
export type TriggerRuleKind = (typeof TRIGGER_RULE_KINDS)[number];
