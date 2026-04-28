import { ToneClassificationSchema } from './tone-classification';

describe('ToneClassificationSchema', () => {
  it('accepts tone=positive with a reasoning string', () => {
    const result = ToneClassificationSchema.parse({
      tone: 'positive',
      reasoning: 'The user is happy with the product.',
    });
    expect(result.tone).toBe('positive');
    expect(result.reasoning).toBe('The user is happy with the product.');
  });

  it('accepts tone=neutral with a reasoning string', () => {
    const result = ToneClassificationSchema.parse({
      tone: 'neutral',
      reasoning: 'The reply is factual and shows no clear sentiment.',
    });
    expect(result.tone).toBe('neutral');
  });

  it('accepts tone=negative with a reasoning string', () => {
    const result = ToneClassificationSchema.parse({
      tone: 'negative',
      reasoning: 'The user expresses frustration and dissatisfaction.',
    });
    expect(result.tone).toBe('negative');
  });

  it('rejects an unknown enum value for tone', () => {
    expect(() =>
      ToneClassificationSchema.parse({ tone: 'ambivalent', reasoning: 'some reason' }),
    ).toThrow();
  });

  it('rejects missing tone field', () => {
    expect(() => ToneClassificationSchema.parse({ reasoning: 'some reason' })).toThrow();
  });

  it('rejects empty reasoning string', () => {
    expect(() => ToneClassificationSchema.parse({ tone: 'positive', reasoning: '' })).toThrow(
      /reasoning must not be empty/,
    );
  });

  it('rejects missing reasoning field', () => {
    expect(() => ToneClassificationSchema.parse({ tone: 'positive' })).toThrow();
  });
});
