/**
 * Typed predicate interfaces — one per TriggerRuleKind.
 *
 * These interfaces define the shape of `TriggerRuleConfig.predicateJson` for each
 * standard rule kind. The defaults encoded here reproduce exactly the hardcoded
 * constants that existed in each rule file before Stage A.
 *
 * When seeding new TriggerRuleConfig rows (backfill or new-project hook), use
 * `defaultPredicateFor(kind)` to generate the JSON value.
 */

import { TriggerRuleKind } from '@ai-revenue-manager/shared';

// ---------------------------------------------------------------------------
// Per-kind predicate interfaces
// ---------------------------------------------------------------------------

export interface WelcomePredicate {
  /** Hours window in which a user is still "new" and eligible for welcome. Default: 24. */
  withinHours: number;
  /**
   * Absolute cooldown between welcome drafts to the same user. Decoupled
   * from `withinHours` so a founder lowering withinHours can't briefly
   * re-eligibilise an already-welcomed user. Default: 30 days.
   */
  cooldownDays: number;
}

export interface OnboardingStallPredicate {
  /** Minimum hours a user must have been in onboarding before matching. Default: 48. */
  minStallHours: number;
  /** Maximum key_actions_done allowed to still qualify. Default: 2. */
  maxKeyActions: number;
  /**
   * Hours of cooldown between consecutive onboarding_stall drafts to the
   * SAME user. Independent of `minStallHours`. Default: 96
   * (≈2× minStallHours so a user briefly above-then-back-below the
   * threshold doesn't re-fire).
   */
  cooldownHours: number;
}

export interface ActivationNudgePredicate {
  /** Minimum days of inactivity required. Default: 3. */
  inactiveDays: number;
  /**
   * Maximum key_actions_done a user can have and still qualify for a
   * nudge. Above this they're considered "doing fine on their own."
   * Effective max is clamped to `keyActions.length - 1` inside the rule
   * (the last KeyAction is `stuck_onboarding`'s job, not nudge). Default: 2.
   */
  maxKeyActions: number;
  /**
   * Days of cooldown between consecutive activation_nudge drafts to the
   * SAME user. Independent of `inactiveDays`. Default: 7.
   */
  cooldownDays: number;
}

export interface ConversionPushPredicate {
  /** Minimum trial day (inclusive) to match. Default: 5. */
  trialDayMin: number;
  /** Maximum trial day (inclusive) to match. Default: 10. */
  trialDayMax: number;
  /**
   * Days of cooldown between consecutive conversion_push drafts to the
   * SAME user. Independent of the trial-day window. Default: 7 (one
   * push per natural trial cycle).
   */
  cooldownDays: number;
}

export interface TrialExpiringPredicate {
  /** Hours-ahead window: trial must expire within this many hours. Default: 48. */
  urgencyWindowHours: number;
  /**
   * Hours of cooldown between consecutive trial_expiring drafts to the
   * SAME user. Independent of `urgencyWindowHours` so a user whose
   * trial extends doesn't get re-pinged immediately. Default: 96.
   */
  cooldownHours: number;
}

export interface AtRiskWinbackPredicate {
  /** Minimum days user must have been in at_risk stage. Default: 3. */
  minDaysInactive: number;
  /**
   * Days of cooldown between consecutive at_risk_winback drafts. Independent
   * of `minDaysInactive`. Default: 14 — a winback campaign deserves
   * breathing room before the next attempt.
   */
  cooldownDays: number;
}

export interface PaymentFailedPredicate {
  /** Hours window for looking back at payment_failed events. Default: 24. */
  eventWindowHours: number;
  /**
   * Hours of cooldown between consecutive payment_failed drafts to the
   * SAME user. Independent of `eventWindowHours` so a new payment-failed
   * event right after a stale draft (e.g. event at 23h, draft at 25h)
   * doesn't immediately re-fire. Default: 72 (one dunning per 3 days).
   */
  cooldownHours: number;
}

export interface ChurnedReactivationPredicate {
  /** Minimum days user must have been in churned stage. Default: 7. */
  minDaysSinceCancel: number;
  /**
   * Days of cooldown between consecutive churned_reactivation drafts.
   * Independent of `minDaysSinceCancel`. Default: 30 — churned users
   * should not be pinged frequently; one winback per cycle.
   */
  cooldownDays: number;
}

export interface PlanLimitUpsellPredicate {
  /**
   * Event name the client backend emits when a user approaches a plan cap.
   * Default: 'usage_threshold_reached' — the canonical SDK event emitted by
   * `users.usageThresholdReached(userId, { usagePercent, meter?, limit? })`.
   * Can be overridden per-project to a custom event name if the founder
   * uses `events.track()` with a different name for usage signals.
   */
  usageEventName: string;
  /** Fire when the most recent matching event's `usagePercent` ≥ this value. Default: 80. */
  usagePercentThreshold: number;
  /** How far back to look for the threshold event. Default: 168 (7 days). */
  lookbackHours: number;
  /** Suppression window — don't fire again within N days of the last upsell draft. Default: 30. */
  cooldownDays: number;
}

export interface RenewalReminderPredicate {
  /**
   * Fire when a paying user's next auto-renewal — derived from
   * `TrackedUser.planInterval` (`'monthly' | 'yearly'`) and `planChangedAt`
   * (denormalized at ingest from `subscription_changed`) — falls within this
   * many days from now. Default: 7. Users on `'lifetime'` interval are
   * excluded (no renewal).
   */
  daysBefore: number;
  /** Suppression window — don't fire again within N days of the last reminder. Default: 30. */
  cooldownDays: number;
}

// ---------------------------------------------------------------------------
// Discriminated union
// ---------------------------------------------------------------------------

export type StandardPredicate =
  | { kind: 'welcome'; predicate: WelcomePredicate }
  | { kind: 'onboarding_stall'; predicate: OnboardingStallPredicate }
  | { kind: 'activation_nudge'; predicate: ActivationNudgePredicate }
  | { kind: 'conversion_push'; predicate: ConversionPushPredicate }
  | { kind: 'trial_expiring'; predicate: TrialExpiringPredicate }
  | { kind: 'at_risk_winback'; predicate: AtRiskWinbackPredicate }
  | { kind: 'payment_failed'; predicate: PaymentFailedPredicate }
  | { kind: 'churned_reactivation'; predicate: ChurnedReactivationPredicate }
  | { kind: 'plan_limit_upsell'; predicate: PlanLimitUpsellPredicate }
  | { kind: 'renewal_reminder'; predicate: RenewalReminderPredicate };

// ---------------------------------------------------------------------------
// Default predicate factory — reproduces today's hardcoded constants
// ---------------------------------------------------------------------------

const DEFAULTS: Record<
  Exclude<TriggerRuleKind, 'custom_segment'>,
  StandardPredicate['predicate']
> = {
  welcome: { withinHours: 24, cooldownDays: 30 } satisfies WelcomePredicate,
  onboarding_stall: {
    minStallHours: 48,
    maxKeyActions: 2,
    cooldownHours: 96,
  } satisfies OnboardingStallPredicate,
  activation_nudge: {
    inactiveDays: 3,
    maxKeyActions: 2,
    cooldownDays: 7,
  } satisfies ActivationNudgePredicate,
  conversion_push: {
    trialDayMin: 5,
    trialDayMax: 10,
    cooldownDays: 7,
  } satisfies ConversionPushPredicate,
  trial_expiring: {
    urgencyWindowHours: 48,
    cooldownHours: 96,
  } satisfies TrialExpiringPredicate,
  at_risk_winback: { minDaysInactive: 3, cooldownDays: 14 } satisfies AtRiskWinbackPredicate,
  payment_failed: { eventWindowHours: 24, cooldownHours: 72 } satisfies PaymentFailedPredicate,
  churned_reactivation: {
    minDaysSinceCancel: 7,
    cooldownDays: 30,
  } satisfies ChurnedReactivationPredicate,
  plan_limit_upsell: {
    usageEventName: 'usage_threshold_reached',
    usagePercentThreshold: 80,
    lookbackHours: 168,
    cooldownDays: 30,
  } satisfies PlanLimitUpsellPredicate,
  renewal_reminder: { daysBefore: 7, cooldownDays: 30 } satisfies RenewalReminderPredicate,
};

/**
 * Returns the default predicateJson object for a given standard rule kind.
 * Overloaded so the return type narrows to the concrete predicate interface
 * when the kind literal is known at the call site.
 *
 * Call `JSON.stringify(defaultPredicateFor(kind))` to get the JSON string to upsert.
 */
export function defaultPredicateFor(kind: 'welcome'): WelcomePredicate;
export function defaultPredicateFor(kind: 'onboarding_stall'): OnboardingStallPredicate;
export function defaultPredicateFor(kind: 'activation_nudge'): ActivationNudgePredicate;
export function defaultPredicateFor(kind: 'conversion_push'): ConversionPushPredicate;
export function defaultPredicateFor(kind: 'trial_expiring'): TrialExpiringPredicate;
export function defaultPredicateFor(kind: 'at_risk_winback'): AtRiskWinbackPredicate;
export function defaultPredicateFor(kind: 'payment_failed'): PaymentFailedPredicate;
export function defaultPredicateFor(kind: 'churned_reactivation'): ChurnedReactivationPredicate;
export function defaultPredicateFor(kind: 'plan_limit_upsell'): PlanLimitUpsellPredicate;
export function defaultPredicateFor(kind: 'renewal_reminder'): RenewalReminderPredicate;
export function defaultPredicateFor(
  kind: Exclude<TriggerRuleKind, 'custom_segment'>,
): StandardPredicate['predicate'];
export function defaultPredicateFor(
  kind: Exclude<TriggerRuleKind, 'custom_segment'>,
): StandardPredicate['predicate'] {
  return DEFAULTS[kind];
}
