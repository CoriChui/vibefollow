/**
 * compile-predicate.spec.ts
 *
 * Table-driven unit tests for the DSL compiler.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { ZodError } from 'zod';
import { compilePredicate, NeedsIndexWarning } from './compile-predicate.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Extracts the flat AND clause array from the compiled where for easy assertions. */
function getAnds(result: ReturnType<typeof compilePredicate>) {
  const { AND } = result.where as { AND: object[] };
  return AND;
}

// ---------------------------------------------------------------------------
// Valid predicates — each allowlisted field / operator
// ---------------------------------------------------------------------------

describe('compilePredicate — valid predicates', () => {
  it('lifecycleStage { in } → Prisma where + indexedFields', () => {
    const result = compilePredicate({ lifecycleStage: { in: ['trial', 'onboarding'] } });
    const ands = getAnds(result);
    expect(ands).toContainEqual({ lifecycleStage: { in: ['trial', 'onboarding'] } });
    expect(result.indexedFields).toContain('lifecycleStage');
  });

  it('lifecycleStage { eq } → scalar where', () => {
    const result = compilePredicate({ lifecycleStage: { eq: 'converted' } });
    const ands = getAnds(result);
    expect(ands).toContainEqual({ lifecycleStage: 'converted' });
    expect(result.indexedFields).toContain('lifecycleStage');
  });

  it('planInterval { in } → Prisma where', () => {
    const result = compilePredicate({ planInterval: { in: ['monthly', 'yearly'] } });
    const ands = getAnds(result);
    expect(ands).toContainEqual({ planInterval: { in: ['monthly', 'yearly'] } });
    expect(result.indexedFields).toContain('planInterval');
  });

  it('planInterval { eq } → scalar where', () => {
    const result = compilePredicate({ planInterval: { eq: 'lifetime' } });
    const ands = getAnds(result);
    expect(ands).toContainEqual({ planInterval: 'lifetime' });
    expect(result.indexedFields).toContain('planInterval');
  });

  it('lastEventAt { olderThanDays } → lt threshold', () => {
    const result = compilePredicate({ lastEventAt: { olderThanDays: 7 } });
    const ands = getAnds(result);
    const clause = ands.find((a) => 'lastEventAt' in a) as { lastEventAt: { lt: Date } };
    expect(clause).toBeDefined();
    expect(clause.lastEventAt.lt).toBeInstanceOf(Date);
    // The threshold should be in the past (< now)
    expect(clause.lastEventAt.lt.getTime()).toBeLessThan(Date.now());
    expect(result.indexedFields).toContain('lastEventAt');
  });

  it('lastEventAt { newerThanDays } → gte threshold', () => {
    const result = compilePredicate({ lastEventAt: { newerThanDays: 3 } });
    const ands = getAnds(result);
    const clause = ands.find((a) => 'lastEventAt' in a) as { lastEventAt: { gte: Date } };
    expect(clause).toBeDefined();
    expect(clause.lastEventAt.gte).toBeInstanceOf(Date);
    expect(result.indexedFields).toContain('lastEventAt');
  });

  it.each([
    ['gt', { gt: 5000 }],
    ['gte', { gte: 5000 }],
    ['lt', { lt: 10000 }],
    ['lte', { lte: 10000 }],
    ['eq', { eq: 7500 }],
  ] as const)('planMrr { %s } → Prisma where', (_op, predicate) => {
    const result = compilePredicate({ planMrr: predicate });
    const ands = getAnds(result);
    const op = Object.keys(predicate)[0];
    const val = (predicate as Record<string, number>)[op];
    expect(ands).toContainEqual({ planMrr: { [op]: val } });
    expect(result.indexedFields).toContain('planMrr');
  });

  it('traits { eq } → path equals', () => {
    const result = compilePredicate({
      lifecycleStage: { in: ['trial'] },
      traits: { plan: { eq: 'pro' } },
    });
    const ands = getAnds(result);
    expect(ands).toContainEqual({ traits: { path: ['plan'], equals: 'pro' } });
    // traits alone does not add to indexedFields but the lifecycleStage does
    expect(result.indexedFields).toContain('lifecycleStage');
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it('traits { in } → OR of path equals clauses', () => {
    const result = compilePredicate({
      planInterval: { eq: 'monthly' },
      traits: { tier: { in: ['gold', 'platinum'] } },
    });
    const ands = getAnds(result);
    const orClause = ands.find((a) => 'OR' in a) as { OR: object[] };
    expect(orClause).toBeDefined();
    expect(orClause.OR).toHaveLength(2);
  });

  it('hasKeyAction { gte } → throws UnsupportedDslFieldError (Stage A)', () => {
    // Pre-2026-05-27 the compiler accepted hasKeyAction and silently
    // dropped the clause — predicates like `hasKeyAction: { gte: 2 }`
    // returned an unfiltered cohort. Stage B will implement the
    // post-filter; until then the compiler throws so callers don't
    // ship a contract violation.
    expect(() => compilePredicate({ hasKeyAction: { gte: 2 } })).toThrow(
      /unsupported_dsl_field: hasKeyAction/,
    );
  });

  it('hasKeyAction { lt } → throws UnsupportedDslFieldError (Stage A)', () => {
    expect(() => compilePredicate({ hasKeyAction: { lt: 1 } })).toThrow(
      /unsupported_dsl_field: hasKeyAction/,
    );
  });

  it('hasKeyAction { eq } → throws UnsupportedDslFieldError (Stage A)', () => {
    // Even `hasKeyAction: { eq: 0 }` (a perfectly valid "has none"
    // intent) throws — semantics are unambiguous but the matcher
    // isn't wired yet.
    expect(() => compilePredicate({ hasKeyAction: { eq: 0 } })).toThrow(
      /unsupported_dsl_field: hasKeyAction/,
    );
  });

  it('multiple fields → all indexedFields present', () => {
    const result = compilePredicate({
      lifecycleStage: { in: ['trial'] },
      planMrr: { gte: 1000 },
    });
    expect(result.indexedFields).toContain('lifecycleStage');
    expect(result.indexedFields).toContain('planMrr');
  });
});

// ---------------------------------------------------------------------------
// Standard guards — always present
// ---------------------------------------------------------------------------

describe('compilePredicate — standard guards', () => {
  it('manuallyDisabled=false always injected', () => {
    const result = compilePredicate({ lifecycleStage: { in: ['trial'] } });
    const ands = getAnds(result);
    expect(ands).toContainEqual({ manuallyDisabled: false });
  });

  it('negativelyRepliedAt=null always injected', () => {
    const result = compilePredicate({ planInterval: { eq: 'monthly' } });
    const ands = getAnds(result);
    expect(ands).toContainEqual({ negativelyRepliedAt: null });
  });

  it('both guards present with a real indexed predicate (lifecycleStage only)', () => {
    // The original test used a hasKeyAction-only predicate to exercise
    // the guard-injection path — now that hasKeyAction throws, swap to
    // lifecycleStage which the Stage A compiler supports.
    const result = compilePredicate({ lifecycleStage: { eq: 'activated' } });
    const ands = getAnds(result);
    expect(ands).toContainEqual({ manuallyDisabled: false });
    expect(ands).toContainEqual({ negativelyRepliedAt: null });
  });
});

// ---------------------------------------------------------------------------
// NeedsIndexWarning — traits-only predicate
// ---------------------------------------------------------------------------

describe('compilePredicate — NeedsIndexWarning', () => {
  it('traits-only predicate throws NeedsIndexWarning', () => {
    expect(() => compilePredicate({ traits: { plan: { eq: 'pro' } } })).toThrow(NeedsIndexWarning);
  });

  it('empty predicate throws NeedsIndexWarning', () => {
    expect(() => compilePredicate({})).toThrow(NeedsIndexWarning);
  });

  it('NeedsIndexWarning has name "NeedsIndexWarning"', () => {
    try {
      compilePredicate({});
      fail('should have thrown');
    } catch (err) {
      expect((err as Error).name).toBe('NeedsIndexWarning');
    }
  });
});

// ---------------------------------------------------------------------------
// Zod parse errors — unknown fields / operators
// ---------------------------------------------------------------------------

describe('compilePredicate — Zod parse errors', () => {
  it('unknown top-level field throws ZodError', () => {
    expect(() => compilePredicate({ unknownField: { eq: 'foo' } })).toThrow(ZodError);
  });

  it('unknown operator on lifecycleStage throws ZodError', () => {
    expect(() => compilePredicate({ lifecycleStage: { gt: 'trial' } })).toThrow(ZodError);
  });

  it('unknown operator on planMrr throws ZodError', () => {
    expect(() => compilePredicate({ planMrr: { between: [100, 200] } })).toThrow(ZodError);
  });

  it('invalid lifecycle stage value throws ZodError', () => {
    expect(() => compilePredicate({ lifecycleStage: { eq: 'super_user' } })).toThrow(ZodError);
  });

  it('invalid planInterval value throws ZodError', () => {
    expect(() => compilePredicate({ planInterval: { eq: 'biweekly' } })).toThrow(ZodError);
  });

  it('non-object input throws ZodError', () => {
    expect(() => compilePredicate('SELECT * FROM users')).toThrow(ZodError);
  });

  it('null input throws ZodError', () => {
    expect(() => compilePredicate(null)).toThrow(ZodError);
  });
});
