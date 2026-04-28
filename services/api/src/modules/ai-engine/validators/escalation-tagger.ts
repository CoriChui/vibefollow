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

export interface EscalationResult {
  escalate: boolean;
  reason: string | null;
}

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
  // 1. Model self-escalated
  if (parsed.escalate_to_human === true) {
    return {
      escalate: true,
      reason: parsed.escalation_reason ?? 'model_self_escalated',
    };
  }

  // 2. Low confidence
  if (parsed.confidence < confidenceThreshold) {
    return { escalate: true, reason: 'low_confidence' };
  }

  // 3. Topic not in KB
  if (ctx.kbCoverageScore < kbCoverageThreshold) {
    return { escalate: true, reason: 'topic_not_in_kb' };
  }

  // 4. Negative reply history
  if (ctx.userHasNegativeReply === true) {
    return { escalate: true, reason: 'negative_reply_history' };
  }

  // 5. Churn signal (paid → cancelled)
  if (ctx.subscriptionTransition === 'paid_to_cancelled') {
    return { escalate: true, reason: 'churn_signal' };
  }

  // 6. User explicitly asked for a human
  if (ctx.userAskedForHuman === true) {
    return { escalate: true, reason: 'user_asked_for_human' };
  }

  // 7. No escalation triggers fired
  return { escalate: false, reason: null };
}
