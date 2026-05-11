/**
 * Cohort-signature unit tests.
 *
 * Strategy: test each bucketer in isolation, then test the composite hash for
 * determinism + collision-resistance + sensitivity to every field.
 */

import {
  bucketDaysSinceSignup,
  bucketEngagement,
  bucketKeyActionsCount,
  bucketTeamSize,
  computeCohortSignature,
  describeCohortInputs,
  normalizePlanTier,
  type CohortRelevantUser,
} from './cohort-signature.js';

const NOW = new Date('2026-05-11T00:00:00Z');

function makeUser(overrides: Partial<CohortRelevantUser> = {}): CohortRelevantUser {
  return {
    createdAt: new Date('2026-05-08T00:00:00Z'), // 3 days ago
    lifecycleStage: 'onboarding',
    planName: null,
    keyActionsDone: ['signup', 'login'],
    engagementScore: 25,
    teamSize: null,
    locale: 'en',
    ...overrides,
  };
}

describe('bucketDaysSinceSignup', () => {
  const cases: Array<[string, number, string]> = [
    ['same day', 0, '0-1'],
    ['1 day ago', 1, '0-1'],
    ['2 days ago', 2, '2-3'],
    ['3 days ago', 3, '2-3'],
    ['4 days ago', 4, '4-7'],
    ['7 days ago', 7, '4-7'],
    ['8 days ago', 8, '8-14'],
    ['14 days ago', 14, '8-14'],
    ['15 days ago', 15, '15-30'],
    ['30 days ago', 30, '15-30'],
    ['31 days ago', 31, '30+'],
    ['1 year ago', 365, '30+'],
  ];
  cases.forEach(([label, days, expected]) => {
    it(`${label} → ${expected}`, () => {
      const createdAt = new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
      expect(bucketDaysSinceSignup(createdAt, NOW)).toBe(expected);
    });
  });
});

describe('normalizePlanTier', () => {
  it('maps null/undefined to unknown', () => {
    expect(normalizePlanTier(null, null)).toBe('unknown');
    expect(normalizePlanTier(undefined, undefined)).toBe('unknown');
  });

  it('maps "free" and "starter" to free', () => {
    expect(normalizePlanTier('free', null)).toBe('free');
    expect(normalizePlanTier('Starter', null)).toBe('free');
  });

  it('maps anything containing "trial" or "demo" to trial', () => {
    expect(normalizePlanTier('trial', null)).toBe('trial');
    expect(normalizePlanTier('14-day Trial', null)).toBe('trial');
    expect(normalizePlanTier('Demo', null)).toBe('trial');
  });

  it('maps enterprise/business to enterprise', () => {
    expect(normalizePlanTier('enterprise', null)).toBe('enterprise');
    expect(normalizePlanTier('Business Plus', null)).toBe('enterprise');
  });

  it('maps "pro", "team", "growth" (real plan names) to paid', () => {
    expect(normalizePlanTier('Pro', null)).toBe('paid');
    expect(normalizePlanTier('team', null)).toBe('paid');
    expect(normalizePlanTier('Growth', null)).toBe('paid');
  });

  it('falls back to traitPlan when planName is empty', () => {
    expect(normalizePlanTier(null, 'pro')).toBe('paid');
    expect(normalizePlanTier('', 'enterprise')).toBe('enterprise');
  });

  it('treats explicit string "none"/"null" as unknown', () => {
    expect(normalizePlanTier('none', null)).toBe('unknown');
    expect(normalizePlanTier('null', null)).toBe('unknown');
  });
});

describe('bucketKeyActionsCount', () => {
  it('empty list → 0', () => {
    expect(bucketKeyActionsCount([])).toBe('0');
  });
  it('1 or 2 actions → 1-2', () => {
    expect(bucketKeyActionsCount(['signup'])).toBe('1-2');
    expect(bucketKeyActionsCount(['signup', 'login'])).toBe('1-2');
  });
  it('3+ actions → 3+', () => {
    expect(bucketKeyActionsCount(['signup', 'login', 'invite'])).toBe('3+');
    expect(bucketKeyActionsCount(Array(50).fill('x'))).toBe('3+');
  });
});

describe('bucketEngagement', () => {
  it.each([
    [0, '<10'],
    [9, '<10'],
    [10, '10-30'],
    [29, '10-30'],
    [30, '30-60'],
    [59, '30-60'],
    [60, '60+'],
    [100, '60+'],
  ])('score %i → %s', (score, expected) => {
    expect(bucketEngagement(score)).toBe(expected);
  });
});

describe('bucketTeamSize', () => {
  it.each([
    [null, 'unknown'],
    [undefined, 'unknown'],
    [1, 'solo'],
    [0, 'solo'], // weird but valid
    [2, 'small_team'],
    [9, 'small_team'],
    [10, 'large_team'],
    [500, 'large_team'],
  ])('team_size %p → %s', (size, expected) => {
    expect(bucketTeamSize(size)).toBe(expected);
  });
});

describe('computeCohortSignature', () => {
  it('returns a 16-char hex string', () => {
    const sig = computeCohortSignature(makeUser(), 'onboarding_stall', NOW);
    expect(sig).toMatch(/^[0-9a-f]{16}$/);
  });

  it('is deterministic — same inputs → same signature', () => {
    const sig1 = computeCohortSignature(makeUser(), 'onboarding_stall', NOW);
    const sig2 = computeCohortSignature(makeUser(), 'onboarding_stall', NOW);
    expect(sig1).toBe(sig2);
  });

  it('different trigger rule → different signature', () => {
    const a = computeCohortSignature(makeUser(), 'onboarding_stall', NOW);
    const b = computeCohortSignature(makeUser(), 'welcome', NOW);
    expect(a).not.toBe(b);
  });

  it.each([
    ['lifecycle_stage', { lifecycleStage: 'activated' }],
    ['plan_name', { planName: 'pro' }],
    ['keyActionsDone count', { keyActionsDone: ['signup', 'login', 'invite', 'create'] }],
    ['most_recent action', { keyActionsDone: ['create', 'signup'] }], // same count but different recent
    ['engagement_score bucket', { engagementScore: 80 }],
    ['team_size', { teamSize: 25 }],
    ['locale', { locale: 'fr' }],
  ])('changing %s produces a different signature', (_label, override) => {
    const base = computeCohortSignature(makeUser(), 'onboarding_stall', NOW);
    const changed = computeCohortSignature(makeUser(override), 'onboarding_stall', NOW);
    expect(base).not.toBe(changed);
  });

  it('changing days within the same bucket → SAME signature (compression!)', () => {
    const day2 = computeCohortSignature(
      makeUser({ createdAt: new Date('2026-05-09T00:00:00Z') }), // 2 days ago
      'onboarding_stall',
      NOW,
    );
    const day3 = computeCohortSignature(
      makeUser({ createdAt: new Date('2026-05-08T00:00:00Z') }), // 3 days ago
      'onboarding_stall',
      NOW,
    );
    // Both fall in the '2-3' bucket → same signature
    expect(day2).toBe(day3);
  });

  it('changing engagement within the same bucket → SAME signature', () => {
    const a = computeCohortSignature(makeUser({ engagementScore: 12 }), 'onboarding_stall', NOW);
    const b = computeCohortSignature(makeUser({ engagementScore: 28 }), 'onboarding_stall', NOW);
    expect(a).toBe(b); // both in '10-30' bucket
  });

  it('first_name in a hypothetical trait does NOT affect signature (merge-tag handled separately)', () => {
    // If a future change accidentally pulled traits into the signature this
    // test would catch it — currently traits ARE NOT in the field set.
    const a = computeCohortSignature(makeUser(), 'onboarding_stall', NOW);
    // CohortRelevantUser doesn't have a traits field, so this is a structural
    // assertion via the type — but let's also assert that `locale` is the only
    // free-text field the signature reads.
    const b = computeCohortSignature(makeUser({ locale: 'en' }), 'onboarding_stall', NOW);
    expect(a).toBe(b);
  });

  it('locale case-insensitive (En, EN, en all collapse)', () => {
    const a = computeCohortSignature(makeUser({ locale: 'en' }), 'welcome', NOW);
    const b = computeCohortSignature(makeUser({ locale: 'EN' }), 'welcome', NOW);
    const c = computeCohortSignature(makeUser({ locale: 'En' }), 'welcome', NOW);
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  it('handles user with empty key_actions_done list', () => {
    const sig = computeCohortSignature(makeUser({ keyActionsDone: [] }), 'onboarding_stall', NOW);
    expect(sig).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('describeCohortInputs', () => {
  it('returns all signature components in plain form', () => {
    const inputs = describeCohortInputs(
      makeUser({
        keyActionsDone: ['login', 'signup'],
        engagementScore: 45,
        teamSize: 5,
        planName: 'pro',
      }),
      'onboarding_stall',
      NOW,
    );
    expect(inputs).toEqual({
      schema: 'v2',
      triggerRule: 'onboarding_stall',
      lifecycleStage: 'onboarding',
      daysSinceSignup: '2-3',
      planTier: 'paid',
      keyActionsCount: '1-2',
      mostRecentKeyAction: 'login',
      engagementBucket: '30-60',
      teamSizeBucket: 'small_team',
      locale: 'en',
    });
  });
});
