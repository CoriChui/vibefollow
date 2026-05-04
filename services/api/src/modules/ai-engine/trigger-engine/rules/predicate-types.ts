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
}

export interface OnboardingStallPredicate {
  /** Minimum hours a user must have been in onboarding before matching. Default: 48. */
  minStallHours: number;
  /** Maximum key_actions_done allowed to still qualify. Default: 2. */
  maxKeyActions: number;
}

export interface ActivationNudgePredicate {
  /** Minimum days of inactivity required. Default: 3. */
  inactiveDays: number;
  /** Maximum key_actions_done — must be ≥ 1 and < total. Not directly a threshold; reserved. Default: 2. */
  maxKeyActions: number;
}

export interface FeatureHighlightPredicate {
  /** Minimum trial day (inclusive) to match. Default: 5. */
  trialDayMin: number;
  /** Maximum trial day (inclusive) to match. Default: 10. */
  trialDayMax: number;
}

export interface TrialExpiringPredicate {
  /** Hours-ahead window: trial must expire within this many hours. Default: 48. */
  urgencyWindowHours: number;
}

export interface AtRiskWinbackPredicate {
  /** Minimum days user must have been in at_risk stage. Default: 3. */
  minDaysInactive: number;
}

export interface UpsellReadyPredicate {
  /** Hours window for looking back at payment_failed events. Default: 24. */
  eventWindowHours: number;
}

export interface ChurnedReactivationPredicate {
  /** Minimum days user must have been in churned stage. Default: 7. */
  minDaysSinceCancel: number;
}

// ---------------------------------------------------------------------------
// Discriminated union
// ---------------------------------------------------------------------------

export type StandardPredicate =
  | { kind: 'welcome'; predicate: WelcomePredicate }
  | { kind: 'onboarding_stall'; predicate: OnboardingStallPredicate }
  | { kind: 'activation_nudge'; predicate: ActivationNudgePredicate }
  | { kind: 'feature_highlight'; predicate: FeatureHighlightPredicate }
  | { kind: 'trial_expiring'; predicate: TrialExpiringPredicate }
  | { kind: 'at_risk_winback'; predicate: AtRiskWinbackPredicate }
  | { kind: 'upsell_ready'; predicate: UpsellReadyPredicate }
  | { kind: 'churned_reactivation'; predicate: ChurnedReactivationPredicate };

// ---------------------------------------------------------------------------
// Default predicate factory — reproduces today's hardcoded constants
// ---------------------------------------------------------------------------

const DEFAULTS: Record<
  Exclude<TriggerRuleKind, 'custom_segment'>,
  StandardPredicate['predicate']
> = {
  welcome: { withinHours: 24 } satisfies WelcomePredicate,
  onboarding_stall: { minStallHours: 48, maxKeyActions: 2 } satisfies OnboardingStallPredicate,
  activation_nudge: { inactiveDays: 3, maxKeyActions: 2 } satisfies ActivationNudgePredicate,
  feature_highlight: { trialDayMin: 5, trialDayMax: 10 } satisfies FeatureHighlightPredicate,
  trial_expiring: { urgencyWindowHours: 48 } satisfies TrialExpiringPredicate,
  at_risk_winback: { minDaysInactive: 3 } satisfies AtRiskWinbackPredicate,
  upsell_ready: { eventWindowHours: 24 } satisfies UpsellReadyPredicate,
  churned_reactivation: { minDaysSinceCancel: 7 } satisfies ChurnedReactivationPredicate,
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
export function defaultPredicateFor(kind: 'feature_highlight'): FeatureHighlightPredicate;
export function defaultPredicateFor(kind: 'trial_expiring'): TrialExpiringPredicate;
export function defaultPredicateFor(kind: 'at_risk_winback'): AtRiskWinbackPredicate;
export function defaultPredicateFor(kind: 'upsell_ready'): UpsellReadyPredicate;
export function defaultPredicateFor(kind: 'churned_reactivation'): ChurnedReactivationPredicate;
export function defaultPredicateFor(
  kind: Exclude<TriggerRuleKind, 'custom_segment'>,
): StandardPredicate['predicate'];
export function defaultPredicateFor(
  kind: Exclude<TriggerRuleKind, 'custom_segment'>,
): StandardPredicate['predicate'] {
  return DEFAULTS[kind];
}
