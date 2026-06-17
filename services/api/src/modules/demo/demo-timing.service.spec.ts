import { DemoTimingService } from './demo-timing.service.js';

describe('DemoTimingService.sendDayFor', () => {
  const svc = new DemoTimingService();

  it('returns day + human copy for onboarding_stall', () => {
    const r = svc.sendDayFor('onboarding_stall');
    expect(r.day).toBe(3);
    expect(r.copy).toContain('3');
  });

  it('welcome fires immediately (day 0)', () => {
    expect(svc.sendDayFor('welcome').day).toBe(0);
  });

  it('covers every TriggerRule with non-empty copy and a non-negative day', () => {
    for (const t of [
      'welcome',
      'onboarding_stall',
      'activation_nudge',
      'conversion_push',
      'at_risk_winback',
      'churned_reactivation',
      'trial_expiring',
      'payment_failed',
      'plan_limit_upsell',
      'renewal_reminder',
      'custom_segment',
    ] as const) {
      const r = svc.sendDayFor(t);
      expect(r.copy.length).toBeGreaterThan(0);
      expect(r.day).toBeGreaterThanOrEqual(0);
    }
  });
});
