/**
 * Escalation tagger.
 *
 * Determines whether a draft should be escalated to human review based on a
 * set of contextual signals. Evaluation uses first-match-wins precedence —
 * the first condition that fires short-circuits evaluation and its reason is
 * returned.
 *
 * All inputs are passed explicitly so the function remains pure (no env reads,
 * no I/O). The caller is responsible for resolving env-derived thresholds
 * (e.g. DRAFT_CONFIDENCE_ESCALATION_THRESHOLD) before invoking.
 */

import { LlmDraftOutput } from '@ai-revenue-manager/shared';

/** Contextual signals used to decide whether to escalate a draft. */
export interface EscalationContext {
  /**
   * Cosine-similarity score of the top-ranked RAG chunk (range [0, 1]).
   * A low score suggests the user's situation is not well covered by the KB.
   */
  kbCoverageScore: number;

  /**
   * Which trigger rule generated this draft. Used to look up a per-rule
   * `kbCoverageThreshold` — welcome / onboarding_stall need almost no KB
   * grounding (founder name + product name is enough), while
   * conversion_push / plan_limit_upsell write product-specific claims and
   * need real RAG hits. Defaults to the global threshold when the rule
   * isn't in `KB_COVERAGE_THRESHOLD_BY_RULE`.
   */
  triggerRule?: string;

  /**
   * True when the user has a negative reply on record.
   * v0: read from TrackedUser.traits.last_reply_sentiment === 'negative'.
   * Will be replaced by a direct Reply table query in feature 10.
   */
  userHasNegativeReply: boolean;

  /**
   * Indicates that the user's subscription has just transitioned from a paid
   * plan to cancelled. Null/undefined when no such transition is detected.
   */
  subscriptionTransition?: 'paid_to_cancelled' | null;

  /**
   * True when the user has explicitly asked to speak with a human.
   * v0: derived from TrackedUser.traits or prior reply heuristics.
   */
  userAskedForHuman: boolean;
}

/**
 * Closed set of structured escalation reasons. Anything stored in
 * `Draft.escalationReason` MUST be one of these — the model's freeform
 * rationale lives in `Draft.escalationNotes` instead. Founders see the
 * narrative; the data layer keys cleanly off the enum.
 */
export type EscalationReason =
  | 'model_self_escalated'
  | 'low_confidence'
  | 'topic_not_in_kb'
  | 'negative_reply_history'
  | 'churn_signal'
  | 'user_asked_for_human';

export interface EscalationResult {
  escalate: boolean;
  /** Structured slug from the enum above, or null when no escalation fired. */
  reason: EscalationReason | null;
  /**
   * Optional free-form narrative the model emitted alongside a self-escalation.
   * Set only when branch 1 fires AND `parsed.escalation_reason` is non-empty.
   * Capped to 500 chars by the upstream Zod schema; persisted into
   * `Draft.escalationNotes`. Null in every other case.
   */
  notes: string | null;
}

/**
 * Per-rule overrides for the KB-coverage threshold. Rules absent from
 * this map fall back to the global `kbCoverageThreshold` (default 0.4).
 *
 * The thresholds reflect how much product-specific grounding each rule
 * needs to write a non-hallucinated email:
 *
 *   - welcome / onboarding_stall:  ~0.15
 *       A welcome email is "hi, welcome, here's the founder, reply if
 *       you're confused." It needs the founder's name and the product
 *       name. Even a homepage-only KB has enough signal.
 *
 *   - activation_nudge / conversion_push / plan_limit_upsell /
 *     renewal_reminder:  default (0.4)
 *       These reference product features, pricing tiers, and usage
 *       behavior. A thin KB will produce hallucinations.
 *
 *   - payment_failed / churned_reactivation / at_risk_winback /
 *     trial_expiring:  ~0.25
 *       Transactional and behavioral; some product grounding helps
 *       but the customer-state context carries most of the weight.
 */
export const KB_COVERAGE_THRESHOLD_BY_RULE: Readonly<Record<string, number>> = {
  welcome: 0.15,
  onboarding_stall: 0.15,
  payment_failed: 0.25,
  trial_expiring: 0.25,
  at_risk_winback: 0.25,
  churned_reactivation: 0.25,
};

/**
 * Tag whether a draft should be escalated to human review.
 *
 * Precedence order (first match wins):
 *  1. parsed.escalate_to_human === true  → 'model_self_escalated' (or custom reason)
 *  2. parsed.confidence < confidenceThreshold → 'low_confidence'
 *  3. ctx.kbCoverageScore < kbCoverageThreshold → 'topic_not_in_kb'
 *  4. ctx.userHasNegativeReply === true → 'negative_reply_history'
 *  5. ctx.subscriptionTransition === 'paid_to_cancelled' → 'churn_signal'
 *  6. ctx.userAskedForHuman === true → 'user_asked_for_human'
 *  7. Otherwise → { escalate: false, reason: null }
 *
 * @param parsed               - Parsed LLM output.
 * @param ctx                  - Contextual signals.
 * @param confidenceThreshold  - Minimum acceptable confidence score. Typically
 *                               DRAFT_CONFIDENCE_ESCALATION_THRESHOLD (default 0.7).
 *                               The caller reads this from parseEnv() and passes it in.
 * @param kbCoverageThreshold  - Minimum acceptable top-1 RAG chunk score (default 0.4).
 *                               Parameterizable for future per-project tuning.
 */
export function tagEscalation(
  parsed: LlmDraftOutput,
  ctx: EscalationContext,
  confidenceThreshold: number,
  kbCoverageThreshold = 0.4,
): EscalationResult {
  // 1. Model self-escalated.
  //    The structured reason is ALWAYS `model_self_escalated`. The model's
  //    freeform rationale (when present) flows to `notes` so it can render
  //    inline in the founder UI without breaking clustering or contaminating
  //    the structured-reason audit field. Prior versions persisted the
  //    rationale into `reason` directly, which produced N distinct per-draft
  //    keys for what was conceptually one escalation bucket.
  if (parsed.escalate_to_human === true) {
    const raw = parsed.escalation_reason?.trim();
    return {
      escalate: true,
      reason: 'model_self_escalated',
      notes: raw && raw.length > 0 ? raw : null,
    };
  }

  // 2. Low confidence
  if (parsed.confidence < confidenceThreshold) {
    return { escalate: true, reason: 'low_confidence', notes: null };
  }

  // 3. Topic not in KB — checked against a per-rule threshold when the
  //    rule appears in KB_COVERAGE_THRESHOLD_BY_RULE, else the global.
  const effectiveKbThreshold =
    ctx.triggerRule && ctx.triggerRule in KB_COVERAGE_THRESHOLD_BY_RULE
      ? KB_COVERAGE_THRESHOLD_BY_RULE[ctx.triggerRule]
      : kbCoverageThreshold;
  if (ctx.kbCoverageScore < effectiveKbThreshold) {
    return { escalate: true, reason: 'topic_not_in_kb', notes: null };
  }

  // 4. Negative reply history
  if (ctx.userHasNegativeReply === true) {
    return { escalate: true, reason: 'negative_reply_history', notes: null };
  }

  // 5. Churn signal (paid → cancelled)
  if (ctx.subscriptionTransition === 'paid_to_cancelled') {
    return { escalate: true, reason: 'churn_signal', notes: null };
  }

  // 6. User explicitly asked for a human
  if (ctx.userAskedForHuman === true) {
    return { escalate: true, reason: 'user_asked_for_human', notes: null };
  }

  // 7. No escalation triggers fired
  return { escalate: false, reason: null, notes: null };
}
