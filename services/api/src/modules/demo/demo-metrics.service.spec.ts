import { DemoMetricsService } from './demo-metrics.service.js';

describe('DemoMetricsService.estimate', () => {
  const svc = new DemoMetricsService();

  it('anchors on the trigger benchmark and is deterministic', () => {
    const a = svc.estimate({
      triggerRule: 'welcome',
      subject: 'Welcome to Acme, Jane',
      bodyText: 'Short clear body with one CTA.',
    });
    const b = svc.estimate({
      triggerRule: 'welcome',
      subject: 'Welcome to Acme, Jane',
      bodyText: 'Short clear body with one CTA.',
    });
    expect(a).toEqual(b);
    expect(a.openRatePct).toBeGreaterThan(0);
    expect(a.basis.toLowerCase()).toContain('welcome');
  });

  it('winback opens lower than welcome (benchmark ordering)', () => {
    const w = svc.estimate({ triggerRule: 'welcome', subject: 'Hi there', bodyText: 'body' });
    const r = svc.estimate({
      triggerRule: 'at_risk_winback',
      subject: 'Hi there',
      bodyText: 'body',
    });
    expect(r.openRatePct).toBeLessThan(w.openRatePct);
  });

  it('spam-y subject lowers open rate vs a clean one; results stay clamped', () => {
    const clean = svc.estimate({
      triggerRule: 'welcome',
      subject: 'Your first step inside',
      bodyText: 'body',
    });
    const spam = svc.estimate({
      triggerRule: 'welcome',
      subject: 'FREE!!! ACT NOW WINNER $$$',
      bodyText: 'body',
    });
    expect(spam.openRatePct).toBeLessThan(clean.openRatePct);
    expect(spam.openRatePct).toBeGreaterThanOrEqual(15);
    expect(clean.openRatePct).toBeLessThanOrEqual(70);
    expect(clean.ctaRatePct).toBeGreaterThanOrEqual(0.5);
    expect(clean.ctaRatePct).toBeLessThanOrEqual(8);
  });

  it('covers every TriggerRule without throwing', () => {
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
      const e = svc.estimate({
        triggerRule: t,
        subject: 'A reasonable subject line here',
        bodyText: 'A reasonable body.',
      });
      expect(e.openRatePct).toBeGreaterThanOrEqual(15);
      expect(e.basis.length).toBeGreaterThan(0);
    }
  });
});
