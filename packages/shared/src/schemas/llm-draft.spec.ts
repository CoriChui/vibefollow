import { LlmDraftOutputSchema, bodyTextWordCount } from './llm-draft';

const validDraft = {
  subject: 'Welcome to the platform',
  body_html: '<p>Hello, welcome!</p>',
  body_text: 'Hello, welcome to the platform. We are glad to have you.',
  cta_text: 'Get started',
  cta_url: 'https://example.com/start',
  reasoning: 'User just signed up and needs onboarding nudge.',
  confidence: 0.85,
  escalate_to_human: false,
  escalation_reason: null,
};

describe('LlmDraftOutputSchema', () => {
  it('parses a valid draft', () => {
    const result = LlmDraftOutputSchema.parse(validDraft);
    expect(result.subject).toBe(validDraft.subject);
    expect(result.confidence).toBe(0.85);
    expect(result.escalate_to_human).toBe(false);
    expect(result.escalation_reason).toBeNull();
  });

  it('rejects subject with 51 or more characters', () => {
    const longSubject = 'A'.repeat(51);
    expect(() => LlmDraftOutputSchema.parse({ ...validDraft, subject: longSubject })).toThrow(
      /50 characters or fewer/,
    );
  });

  it('accepts subject with exactly 50 characters', () => {
    const exactSubject = 'A'.repeat(50);
    const result = LlmDraftOutputSchema.parse({ ...validDraft, subject: exactSubject });
    expect(result.subject).toHaveLength(50);
  });

  it('rejects body_text with 151 or more words', () => {
    const words = Array.from({ length: 151 }, (_, i) => `word${i}`);
    const body_text = words.join(' ');
    expect(() => LlmDraftOutputSchema.parse({ ...validDraft, body_text })).toThrow(
      /150 words or fewer/,
    );
  });

  it('accepts body_text with exactly 150 words', () => {
    const words = Array.from({ length: 150 }, (_, i) => `word${i}`);
    const body_text = words.join(' ');
    const result = LlmDraftOutputSchema.parse({ ...validDraft, body_text });
    expect(bodyTextWordCount(result.body_text)).toBe(150);
  });

  it('rejects confidence below 0', () => {
    expect(() => LlmDraftOutputSchema.parse({ ...validDraft, confidence: -0.1 })).toThrow();
  });

  it('rejects confidence above 1', () => {
    expect(() => LlmDraftOutputSchema.parse({ ...validDraft, confidence: 1.1 })).toThrow();
  });

  it('accepts confidence at boundary values 0 and 1', () => {
    expect(LlmDraftOutputSchema.parse({ ...validDraft, confidence: 0 }).confidence).toBe(0);
    expect(LlmDraftOutputSchema.parse({ ...validDraft, confidence: 1 }).confidence).toBe(1);
  });

  it('rejects a draft missing the required subject field', () => {
    const { subject: _subject, ...rest } = validDraft;
    expect(() => LlmDraftOutputSchema.parse(rest)).toThrow();
  });

  it('rejects a draft missing cta_url', () => {
    const { cta_url: _ctaUrl, ...rest } = validDraft;
    expect(() => LlmDraftOutputSchema.parse(rest)).toThrow();
  });

  it('rejects an invalid cta_url (not a URL)', () => {
    expect(() => LlmDraftOutputSchema.parse({ ...validDraft, cta_url: 'not-a-url' })).toThrow(
      /URL/,
    );
  });

  // Defence against an XSS-shaped LLM output flowing into the cohort path
  // (which renders cta_url unescaped during merge-tag substitution).
  it('rejects javascript: cta_url', () => {
    expect(() =>
      LlmDraftOutputSchema.parse({ ...validDraft, cta_url: 'javascript:alert(1)' }),
    ).toThrow(/http, https, or mailto/);
  });

  it('rejects data: cta_url', () => {
    expect(() =>
      LlmDraftOutputSchema.parse({
        ...validDraft,
        cta_url: 'data:text/html,<script>alert(1)</script>',
      }),
    ).toThrow(/http, https, or mailto/);
  });

  it('accepts mailto: cta_url', () => {
    const result = LlmDraftOutputSchema.parse({ ...validDraft, cta_url: 'mailto:hi@example.com' });
    expect(result.cta_url).toBe('mailto:hi@example.com');
  });

  it('rejects escalation_reason longer than 500 chars', () => {
    expect(() =>
      LlmDraftOutputSchema.parse({
        ...validDraft,
        escalate_to_human: true,
        escalation_reason: 'a'.repeat(501),
      }),
    ).toThrow(/500 characters or fewer/);
  });

  it('accepts escalation_reason at exactly 500 chars', () => {
    const reason = 'a'.repeat(500);
    const result = LlmDraftOutputSchema.parse({
      ...validDraft,
      escalate_to_human: true,
      escalation_reason: reason,
    });
    expect(result.escalation_reason).toHaveLength(500);
  });

  it('rejects a draft missing confidence', () => {
    const { confidence: _confidence, ...rest } = validDraft;
    expect(() => LlmDraftOutputSchema.parse(rest)).toThrow();
  });

  it('accepts escalation_reason as a non-null string', () => {
    const result = LlmDraftOutputSchema.parse({
      ...validDraft,
      escalate_to_human: true,
      escalation_reason: 'Topic not found in knowledge base.',
    });
    expect(result.escalation_reason).toBe('Topic not found in knowledge base.');
  });
});

describe('bodyTextWordCount', () => {
  it('returns 0 for an empty string', () => {
    expect(bodyTextWordCount('')).toBe(0);
  });

  it('returns 0 for a whitespace-only string', () => {
    expect(bodyTextWordCount('   ')).toBe(0);
  });

  it('counts words correctly', () => {
    expect(bodyTextWordCount('hello world foo')).toBe(3);
  });

  it('handles multiple spaces between words', () => {
    expect(bodyTextWordCount('hello  world')).toBe(2);
  });
});
