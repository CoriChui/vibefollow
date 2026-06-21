import { PLANS, planAllowsSequences, planAllowsPerUserStrategy, PLAN_FEATURES } from './billing';

describe('planAllowsSequences', () => {
  it('returns false for the trial plan (sequences are paid-only)', () => {
    expect(planAllowsSequences('trial')).toBe(false);
  });

  it('returns true for each paid plan', () => {
    for (const plan of PLANS) {
      if (plan === 'trial') continue;
      expect(planAllowsSequences(plan)).toBe(true);
    }
  });

  it('has a sequences feature flag for every plan', () => {
    for (const plan of PLANS) {
      expect(PLAN_FEATURES[plan]).toHaveProperty('sequences');
    }
  });

  it('is backed by the PLAN_FEATURES map', () => {
    for (const plan of PLANS) {
      expect(planAllowsSequences(plan)).toBe(PLAN_FEATURES[plan].sequences);
    }
  });
});

describe('planAllowsPerUserStrategy', () => {
  it('returns false for the trial plan (per_user_sonnet is paid-only)', () => {
    expect(planAllowsPerUserStrategy('trial')).toBe(false);
  });

  it('returns true for each paid plan', () => {
    for (const plan of PLANS) {
      if (plan === 'trial') continue;
      expect(planAllowsPerUserStrategy(plan)).toBe(true);
    }
  });

  it('has a perUserStrategy feature flag for every plan', () => {
    for (const plan of PLANS) {
      expect(PLAN_FEATURES[plan]).toHaveProperty('perUserStrategy');
    }
  });

  it('is backed by the PLAN_FEATURES map', () => {
    for (const plan of PLANS) {
      expect(planAllowsPerUserStrategy(plan)).toBe(PLAN_FEATURES[plan].perUserStrategy);
    }
  });
});
