import { STARTER_MOMENTS, momentInstruction, fallbackSlotsFor } from './starter-email-moments.js';

describe('starter-email-moments', () => {
  it('defines exactly the three reveal moments in order', () => {
    expect(STARTER_MOMENTS).toEqual(['welcome', 'onboarding_stall', 'trial_expiring']);
  });

  it('gives each moment a distinct, non-empty instruction', () => {
    const texts = STARTER_MOMENTS.map(momentInstruction);
    expect(texts.every((t) => t.trim().length > 20)).toBe(true);
    expect(new Set(texts).size).toBe(STARTER_MOMENTS.length);
  });

  it('provides safe fallback slots per moment (valid CTA, non-empty subject)', () => {
    for (const m of STARTER_MOMENTS) {
      const f = fallbackSlotsFor(m);
      expect(f.subjectSamples).toHaveLength(3);
      expect(f.subjectSamples[0].length).toBeGreaterThan(0);
      expect(f.ctaUrl).toMatch(/^https?:\/\//);
      expect(f.bodyParagraphs.length).toBeGreaterThanOrEqual(2);
    }
  });
});
