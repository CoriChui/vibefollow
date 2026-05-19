/**
 * Reserved event names wired into the lifecycle engine. Custom events
 * (key actions, engagement signals) MUST NOT use these names.
 *
 * Source of truth — imported by both the lifecycle engine (Tier 1
 * routing) and the key-actions validator (Tier 2 rejection).
 */
export const STANDARD_EVENT_NAMES = [
  'user_signed_up',
  'trial_started',
  'feature_used',
  'onboarding_step',
  'subscription_changed',
  'subscription_cancelled',
  'payment_failed',
  'trial_expiring',
  'user_invited',
  'usage_threshold_reached',
] as const;

export type StandardEventName = (typeof STANDARD_EVENT_NAMES)[number];

export function isStandardEventName(name: string): name is StandardEventName {
  return (STANDARD_EVENT_NAMES as readonly string[]).includes(name.toLowerCase());
}
