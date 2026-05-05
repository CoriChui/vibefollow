import { validateDraftContent } from './content-validator.js';
import type { LlmDraftOutput } from '@ai-revenue-manager/shared';
import type { RagQueryResultDto } from '@ai-revenue-manager/shared';

// ── Fixtures ──────────────────────────────────────────────────────────────────

/** A minimal valid draft that passes all checks. */
function buildValidDraft(overrides: Partial<LlmDraftOutput> = {}): LlmDraftOutput {
  return {
    subject: 'A short, clean subject line',
    body_html: '<p>Hello, welcome to our product.</p>',
    body_text: 'Hello, welcome to our product. We are glad to have you on board.',
    cta_text: 'Get started',
    cta_url: 'https://example.com/start',
    reasoning: 'User signed up recently and has not completed onboarding.',
    confidence: 0.85,
    escalate_to_human: false,
    escalation_reason: null,
    ...overrides,
  };
}

function buildChunks(n = 0): RagQueryResultDto[] {
  return Array.from({ length: n }, (_, i) => ({
    chunkId: `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`,
    sourceId: `00000000-0000-0000-0001-${String(i).padStart(12, '0')}`,
    content: `KB chunk content ${i}`,
    score: 0.9 - i * 0.1,
  }));
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('validateDraftContent', () => {
  // Case 1: Clean pass
  it('returns ok=true with no violations for a clean draft', () => {
    const result = validateDraftContent(buildValidDraft(), buildChunks(), []);
    expect(result.ok).toBe(true);
    expect(result.violations).toHaveLength(0);
  });

  // Case 2: Subject too long (51 characters)
  it('flags subject_too_long when subject exceeds 50 characters', () => {
    const subject = 'A'.repeat(51); // exactly 51 chars
    const result = validateDraftContent(buildValidDraft({ subject }), buildChunks(), []);
    expect(result.ok).toBe(false);
    const codes = result.violations.map((v) => v.code);
    expect(codes).toContain('subject_too_long');
  });

  // Case 3: Body too long (151 words)
  it('flags body_too_long when body_text exceeds 150 words', () => {
    const body_text = Array.from({ length: 151 }, (_, i) => `word${i}`).join(' ');
    const result = validateDraftContent(buildValidDraft({ body_text }), buildChunks(), []);
    expect(result.ok).toBe(false);
    const codes = result.violations.map((v) => v.code);
    expect(codes).toContain('body_too_long');
  });

  // Case 4: Multiple CTAs
  it('flags multiple_ctas when draft contains more than one CTA-like construct', () => {
    const body_html =
      '<p>Click here to <a href="https://example.com/a">start</a> ' +
      'or <a href="https://example.com/b">learn more</a>.</p>';
    const body_text = 'Click here to start or learn more.';
    const result = validateDraftContent(
      buildValidDraft({ body_html, body_text }),
      buildChunks(),
      [],
    );
    expect(result.ok).toBe(false);
    const codes = result.violations.map((v) => v.code);
    expect(codes).toContain('multiple_ctas');
  });

  // Regression: a normal single-CTA email used to be rejected because:
  //   - the validator scanned body_html AND body_text and summed counts,
  //   - and the same anchor tag contributed both an href match (1) and a
  //     phrase match ("Get started", another 1).
  // A clean email with one button now reads as 1 CTA — distinct hrefs only.
  it('accepts a single-CTA draft whose body_text is a plain-text equivalent', () => {
    const body_html =
      '<p>Hi Jane,</p><p>Welcome aboard. ' +
      '<a href="https://example.com/onboarding">Get started</a></p>';
    const body_text = 'Hi Jane,\n\nWelcome aboard. Get started: https://example.com/onboarding';
    const result = validateDraftContent(
      buildValidDraft({ body_html, body_text }),
      buildChunks(),
      [],
    );
    const codes = result.violations.map((v) => v.code);
    expect(codes).not.toContain('multiple_ctas');
  });

  it('treats two anchors that share the same href as a single CTA', () => {
    const body_html =
      '<p><a href="https://example.com/x">Start</a> or ' +
      '<a href="https://example.com/x">click here</a> to begin.</p>';
    const result = validateDraftContent(
      buildValidDraft({ body_html, body_text: 'Start or click here.' }),
      buildChunks(),
      [],
    );
    const codes = result.violations.map((v) => v.code);
    expect(codes).not.toContain('multiple_ctas');
  });

  // Case 5: Competitor mention — case-insensitive ('mailchimp' in list, body says 'Mailchimp')
  it('flags competitor_mention case-insensitively', () => {
    const body_text = 'Unlike Mailchimp, our product is simpler.';
    const result = validateDraftContent(buildValidDraft({ body_text }), buildChunks(), [
      'mailchimp',
    ]);
    expect(result.ok).toBe(false);
    const codes = result.violations.map((v) => v.code);
    expect(codes).toContain('competitor_mention');
  });

  // Case 6: Fake urgency
  it('flags fake_urgency for "LAST CHANCE TODAY" in body', () => {
    const body_text = 'LAST CHANCE TODAY to upgrade your plan.';
    const result = validateDraftContent(buildValidDraft({ body_text }), buildChunks(), []);
    expect(result.ok).toBe(false);
    const codes = result.violations.map((v) => v.code);
    expect(codes).toContain('fake_urgency');
  });

  // Case 7: AI self-identification
  it('flags ai_self_id for "As an AI assistant" in body', () => {
    const body_text = 'As an AI assistant, I noticed you have not completed onboarding.';
    const result = validateDraftContent(buildValidDraft({ body_text }), buildChunks(), []);
    expect(result.ok).toBe(false);
    const codes = result.violations.map((v) => v.code);
    expect(codes).toContain('ai_self_id');
  });

  // Case 8: Competitor in body_html only (body_text is clean)
  it('flags competitor_mention when competitor appears in body_html but not body_text', () => {
    const body_text = 'Our product is the best choice for your needs.';
    const body_html =
      '<p>Our product is the best choice for your needs. ' + '<!-- better than Mailchimp --></p>';
    const result = validateDraftContent(buildValidDraft({ body_text, body_html }), buildChunks(), [
      'mailchimp',
    ]);
    expect(result.ok).toBe(false);
    const codes = result.violations.map((v) => v.code);
    expect(codes).toContain('competitor_mention');
  });

  // Edge case: empty competitor list disables competitor check
  it('does not flag competitor_mention when competitorList is empty', () => {
    const body_text = 'Unlike Mailchimp, our product is simpler.';
    const result = validateDraftContent(buildValidDraft({ body_text }), buildChunks(), []);
    expect(result.ok).toBe(true);
    expect(result.violations).toHaveLength(0);
  });

  // Edge case: subject at exactly 50 chars should pass
  it('accepts subject of exactly 50 characters', () => {
    const subject = 'A'.repeat(50);
    const result = validateDraftContent(buildValidDraft({ subject }), buildChunks(), []);
    expect(result.ok).toBe(true);
  });
});
