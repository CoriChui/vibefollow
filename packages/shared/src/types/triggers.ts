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

/**
 * One-line founder-facing description of each rule. Surfaced on the
 * trigger-rules settings page so the founder doesn't have to guess what
 * `at_risk_winback` vs `churned_reactivation` actually fires on.
 *
 * Wording is "imperative outcome → who it targets" so the table reads as
 * "<rule> fires when <description>". Keep ≤ ~120 chars; the UI clamps to
 * a single line with line-clamp-1.
 */
export const TRIGGER_RULE_DESCRIPTIONS: Readonly<Record<TriggerRuleKind, string>> = {
  welcome:
    'Greets a user who just signed up — fires within ~24h of their first user_signed_up event.',
  onboarding_stall:
    'Re-engages a signed-up user who has not completed the key onboarding actions after a stall window.',
  activation_nudge:
    'Nudges a user mid-onboarding who has completed some but not all key actions and gone quiet.',
  conversion_push:
    'Pushes a trial user to convert mid-trial — fires during a configurable window of their trial.',
  trial_expiring:
    'Warns a trial user whose trial ends inside the next urgency window (default 72h).',
  at_risk_winback:
    'Wins back a user the lifecycle engine flagged as at-risk after a period of inactivity.',
  payment_failed:
    'Alerts a paying user when a recent payment failed and there is no in-flight payment-failed draft.',
  churned_reactivation:
    'Reactivates a fully churned user — fires after subscription_cancelled has settled long enough to ask honestly.',
  plan_limit_upsell:
    'Pitches an upgrade to a paying user approaching a plan cap (usage_threshold_reached at the configured percent).',
  renewal_reminder:
    'Nudges a paying user ahead of their auto-renewal date so the founder can confirm value before the charge.',
  custom_segment:
    'Custom rule the founder built with the segment DSL — fires for any user matching the saved predicate.',
};

/**
 * Mapping from trigger-rule kind → the event names it depends on.
 * Drives the "which events does this rule need?" affordance in the settings
 * UI: when the founder hovers/expands a rule row, we can show the events it
 * consumes and whether they've actually been received.
 *
 * Lists the load-bearing event(s); transient signals (lifecycle state,
 * `KeyAction` completion counts, etc.) are not listed because they are
 * derived from the events below or computed from the user record itself.
 *
 * `custom_segment` and `renewal_reminder` have no specific event dependency
 * — both are derived from denormalized TrackedUser state, not a single
 * event-name signal. They map to `[]`.
 */
export const TRIGGER_RULE_EVENT_NAMES: Readonly<Record<TriggerRuleKind, readonly string[]>> = {
  welcome: ['user_signed_up'],
  onboarding_stall: ['user_signed_up'],
  activation_nudge: ['user_signed_up'],
  conversion_push: ['trial_started'],
  trial_expiring: ['trial_started'],
  at_risk_winback: [],
  payment_failed: ['payment_failed'],
  churned_reactivation: ['subscription_cancelled'],
  plan_limit_upsell: ['usage_threshold_reached'],
  renewal_reminder: [],
  custom_segment: [],
};
