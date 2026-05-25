import { tagEscalation } from './escalation-tagger.js';
import type { LlmDraftOutput } from '@ai-revenue-manager/shared';
import type { EscalationContext } from './escalation-tagger.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

function buildParsed(overrides: Partial<LlmDraftOutput> = {}): LlmDraftOutput {
  return {
    subject: 'Your onboarding progress',
    body_html: '<p>Hello, let us help you get started.</p>',
    body_text: 'Hello, let us help you get started.',
    cta_text: 'Continue setup',
    cta_url: 'https://example.com/onboarding',
    reasoning: 'User is stuck in onboarding.',
    confidence: 0.9,
    escalate_to_human: false,
    escalation_reason: null,
    ...overrides,
  };
}

function buildCtx(overrides: Partial<EscalationContext> = {}): EscalationContext {
  return {
    kbCoverageScore: 0.85,
    userHasNegativeReply: false,
    subscriptionTransition: null,
    userAskedForHuman: false,
    ...overrides,
  };
}

/** Default confidence threshold (mirrors env default 0.7). */
const DEFAULT_THRESHOLD = 0.7;

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('tagEscalation', () => {
  // Case 1: Low confidence → 'low_confidence'
  it('escalates with reason=low_confidence when confidence < threshold', () => {
    const result = tagEscalation(buildParsed({ confidence: 0.65 }), buildCtx(), DEFAULT_THRESHOLD);
    expect(result.escalate).toBe(true);
    expect(result.reason).toBe('low_confidence');
  });

  // Case 2: Confidence ≥ threshold + clean ctx → no escalation
  it('does not escalate when confidence >= threshold and context is clean', () => {
    const result = tagEscalation(buildParsed({ confidence: 0.75 }), buildCtx(), DEFAULT_THRESHOLD);
    expect(result.escalate).toBe(false);
    expect(result.reason).toBeNull();
  });

  // Case 3: Good confidence but low KB coverage → 'topic_not_in_kb'
  it('escalates with reason=topic_not_in_kb when kbCoverageScore < 0.4', () => {
    const result = tagEscalation(
      buildParsed({ confidence: 0.85 }),
      buildCtx({ kbCoverageScore: 0.3 }),
      DEFAULT_THRESHOLD,
    );
    expect(result.escalate).toBe(true);
    expect(result.reason).toBe('topic_not_in_kb');
  });

  // Case 4: Good confidence, good KB coverage, but negative reply → 'negative_reply_history'
  it('escalates with reason=negative_reply_history when userHasNegativeReply is true', () => {
    const result = tagEscalation(
      buildParsed({ confidence: 0.85 }),
      buildCtx({ kbCoverageScore: 0.8, userHasNegativeReply: true }),
      DEFAULT_THRESHOLD,
    );
    expect(result.escalate).toBe(true);
    expect(result.reason).toBe('negative_reply_history');
  });

  // Case 5: Paid → cancelled (no negative reply) → 'churn_signal'
  it('escalates with reason=churn_signal for paid_to_cancelled transition', () => {
    const result = tagEscalation(
      buildParsed({ confidence: 0.85 }),
      buildCtx({ kbCoverageScore: 0.8, subscriptionTransition: 'paid_to_cancelled' }),
      DEFAULT_THRESHOLD,
    );
    expect(result.escalate).toBe(true);
    expect(result.reason).toBe('churn_signal');
  });

  // Case 6: User asked for a human → 'user_asked_for_human'
  it('escalates with reason=user_asked_for_human when userAskedForHuman is true', () => {
    const result = tagEscalation(
      buildParsed({ confidence: 0.85 }),
      buildCtx({ kbCoverageScore: 0.8, userAskedForHuman: true }),
      DEFAULT_THRESHOLD,
    );
    expect(result.escalate).toBe(true);
    expect(result.reason).toBe('user_asked_for_human');
  });

  // Case 7: Model self-escalated — reason is ALWAYS the structured slug;
  //         the model's freeform rationale moves to `notes`. This is the
  //         contract enforced after the 2026-05-25 VibeSeo incident: a
  //         model-authored "User shows 'cancelled' subscription status on
  //         day 0…" rationale would previously have leaked into
  //         `Draft.escalationReason` and defeated FE clustering. It now
  //         lands in `escalationNotes` instead.
  it('coerces self-escalation reason to model_self_escalated, freeform → notes', () => {
    const result = tagEscalation(
      buildParsed({
        confidence: 0.85,
        escalate_to_human: true,
        escalation_reason: 'user_expressed_frustration',
      }),
      buildCtx(),
      DEFAULT_THRESHOLD,
    );
    expect(result.escalate).toBe(true);
    expect(result.reason).toBe('model_self_escalated');
    expect(result.notes).toBe('user_expressed_frustration');
  });

  // Regression: long freeform narratives must not bleed into `reason`.
  it('keeps reason structured even when escalation_reason is a long narrative', () => {
    const narrative =
      "User shows 'cancelled' subscription status on day 0 with zero completed actions. Unusual pattern suggests possible signup friction.";
    const result = tagEscalation(
      buildParsed({
        confidence: 0.85,
        escalate_to_human: true,
        escalation_reason: narrative,
      }),
      buildCtx(),
      DEFAULT_THRESHOLD,
    );
    expect(result.reason).toBe('model_self_escalated');
    expect(result.notes).toBe(narrative);
  });

  // Precedence: model self-escalate beats low confidence
  it('uses model_self_escalated reason (not low_confidence) when both apply', () => {
    const result = tagEscalation(
      buildParsed({
        confidence: 0.5, // below threshold — would normally be low_confidence
        escalate_to_human: true,
        escalation_reason: null,
      }),
      buildCtx(),
      DEFAULT_THRESHOLD,
    );
    expect(result.escalate).toBe(true);
    expect(result.reason).toBe('model_self_escalated');
    expect(result.notes).toBeNull();
  });

  // Fallback notes=null when escalate_to_human=true but escalation_reason is null
  it('reason=model_self_escalated, notes=null when parsed.escalation_reason is null', () => {
    const result = tagEscalation(
      buildParsed({ escalate_to_human: true, escalation_reason: null }),
      buildCtx(),
      DEFAULT_THRESHOLD,
    );
    expect(result.reason).toBe('model_self_escalated');
    expect(result.notes).toBeNull();
  });

  // Whitespace-only narratives → notes=null
  it('treats whitespace-only escalation_reason as null notes', () => {
    const result = tagEscalation(
      buildParsed({ escalate_to_human: true, escalation_reason: '   ' }),
      buildCtx(),
      DEFAULT_THRESHOLD,
    );
    expect(result.reason).toBe('model_self_escalated');
    expect(result.notes).toBeNull();
  });

  // ── Per-rule KB-coverage thresholds ─────────────────────────────────────────

  describe('per-rule KB-coverage thresholds', () => {
    it('does NOT escalate a welcome draft with kbCoverage=0.2 (welcome threshold is 0.15)', () => {
      const result = tagEscalation(
        buildParsed({ confidence: 0.85 }),
        buildCtx({ kbCoverageScore: 0.2, triggerRule: 'welcome' }),
        DEFAULT_THRESHOLD,
      );
      expect(result.escalate).toBe(false);
      expect(result.reason).toBeNull();
    });

    it('does NOT escalate an onboarding_stall draft with thin KB (0.2)', () => {
      const result = tagEscalation(
        buildParsed({ confidence: 0.85 }),
        buildCtx({ kbCoverageScore: 0.2, triggerRule: 'onboarding_stall' }),
        DEFAULT_THRESHOLD,
      );
      expect(result.escalate).toBe(false);
    });

    it('DOES escalate a welcome draft when even the welcome threshold fails (0.1 < 0.15)', () => {
      const result = tagEscalation(
        buildParsed({ confidence: 0.85 }),
        buildCtx({ kbCoverageScore: 0.1, triggerRule: 'welcome' }),
        DEFAULT_THRESHOLD,
      );
      expect(result.escalate).toBe(true);
      expect(result.reason).toBe('topic_not_in_kb');
    });

    it('escalates a conversion_push draft at the same KB coverage that passes welcome', () => {
      // 0.2 passes welcome (threshold 0.15) but fails conversion_push (threshold 0.4).
      const result = tagEscalation(
        buildParsed({ confidence: 0.85 }),
        buildCtx({ kbCoverageScore: 0.2, triggerRule: 'conversion_push' }),
        DEFAULT_THRESHOLD,
      );
      expect(result.escalate).toBe(true);
      expect(result.reason).toBe('topic_not_in_kb');
    });

    it('payment_failed uses the mid-tier threshold (0.25)', () => {
      const justAbove = tagEscalation(
        buildParsed({ confidence: 0.85 }),
        buildCtx({ kbCoverageScore: 0.3, triggerRule: 'payment_failed' }),
        DEFAULT_THRESHOLD,
      );
      expect(justAbove.escalate).toBe(false);
      const justBelow = tagEscalation(
        buildParsed({ confidence: 0.85 }),
        buildCtx({ kbCoverageScore: 0.2, triggerRule: 'payment_failed' }),
        DEFAULT_THRESHOLD,
      );
      expect(justBelow.escalate).toBe(true);
      expect(justBelow.reason).toBe('topic_not_in_kb');
    });

    it('falls back to the global threshold when triggerRule is unknown', () => {
      const result = tagEscalation(
        buildParsed({ confidence: 0.85 }),
        buildCtx({ kbCoverageScore: 0.3, triggerRule: 'custom_segment' }),
        DEFAULT_THRESHOLD,
      );
      // 0.3 < global 0.4 → escalates (custom_segment isn't in the override map).
      expect(result.escalate).toBe(true);
      expect(result.reason).toBe('topic_not_in_kb');
    });
  });
});
