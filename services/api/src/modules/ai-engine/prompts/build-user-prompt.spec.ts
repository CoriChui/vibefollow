/**
 * buildAssistantUserPrompt unit tests.
 *
 * Focus: the sequence-position section. Without it, every email in a
 * multi-touch sequence reads as a single-shot "welcome" — which would
 * silently neuter the multi-touch design.
 */

import { buildAssistantUserPrompt, type UserPromptContext } from './build-user-prompt.js';

function baseCtx(overrides: Partial<UserPromptContext> = {}): UserPromptContext {
  return {
    lifecycle: 'onboarding',
    trait_summary: 'team_size=5',
    key_actions_done: 1,
    days_since_signup: 3,
    trigger_rule: 'welcome',
    rag_chunks: [],
    ...overrides,
  };
}

describe('buildAssistantUserPrompt', () => {
  it('omits the sequence-position block entirely for single-shot rules', () => {
    const prompt = buildAssistantUserPrompt(baseCtx());
    expect(prompt).not.toContain('Sequence position');
    expect(prompt).not.toContain('email 1 of');
    expect(prompt).not.toContain('previous email');
  });

  it('includes step-of-total when sequence_step is provided', () => {
    const prompt = buildAssistantUserPrompt(
      baseCtx({
        sequence_step: { stepNumber: 2, totalSteps: 3 },
      }),
    );
    expect(prompt).toContain('## Sequence position');
    expect(prompt).toContain('email 2 of 3');
    expect(prompt).toContain('No previous email in this sequence has been sent yet.');
  });

  it('surfaces the previous subject + hours-since when present', () => {
    const prompt = buildAssistantUserPrompt(
      baseCtx({
        sequence_step: {
          stepNumber: 3,
          totalSteps: 3,
          previousSubject: 'Quick check on your setup',
          hoursSincePreviousStep: 48,
        },
      }),
    );
    expect(prompt).toContain('email 3 of 3');
    expect(prompt).toContain('"Quick check on your setup"');
    expect(prompt).toContain('48h ago');
    // The instruction to vary is the load-bearing line — without it the LLM
    // happily re-uses the same opener / CTA across all steps.
    expect(prompt).toContain(
      'Do NOT repeat the same opening, framing, or CTA as the previous email',
    );
  });

  it('handles missing hoursSincePreviousStep gracefully (drops the suffix)', () => {
    const prompt = buildAssistantUserPrompt(
      baseCtx({
        sequence_step: {
          stepNumber: 2,
          totalSteps: 2,
          previousSubject: 'Welcome to the product',
          hoursSincePreviousStep: null,
        },
      }),
    );
    expect(prompt).toContain('"Welcome to the product"');
    expect(prompt).not.toContain('h ago');
  });
});
