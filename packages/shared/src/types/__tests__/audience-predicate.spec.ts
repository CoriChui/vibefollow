import { AudiencePredicateSchema } from '../audiences';

describe('AudiencePredicateSchema', () => {
  // Positive cases
  it('positive 1: parses {all: [{field, op:eq, value}]}', () => {
    const result = AudiencePredicateSchema.safeParse({
      all: [{ field: 'lifecycleStage', op: 'eq', value: 'trial' }],
    });
    expect(result.success).toBe(true);
  });

  it('positive 2: parses {any: [{...gte...}, {...in...}]}', () => {
    const result = AudiencePredicateSchema.safeParse({
      any: [
        { field: 'mrr', op: 'gte', value: 100 },
        { field: 'lifecycleStage', op: 'in', value: ['trial', 'past_due'] },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('positive 3: parses both all and any branches together', () => {
    const result = AudiencePredicateSchema.safeParse({
      all: [{ field: 'plan', op: 'eq', value: 'pro' }],
      any: [{ field: 'mrr', op: 'gt', value: 50 }],
    });
    expect(result.success).toBe(true);
  });

  // Negative cases
  it('negative 1: rejects empty object with "must have at least one clause"', () => {
    const result = AudiencePredicateSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.message).toMatch(/must have at least one clause/);
    }
  });

  it('negative 2: rejects unknown op', () => {
    const result = AudiencePredicateSchema.safeParse({
      all: [{ field: 'x', op: 'unknown_op' as unknown as string, value: 1 }],
    });
    expect(result.success).toBe(false);
  });

  it('negative 3: rejects missing field', () => {
    const result = AudiencePredicateSchema.safeParse({
      all: [{ op: 'eq', value: 1 } as unknown],
    });
    expect(result.success).toBe(false);
  });
});
