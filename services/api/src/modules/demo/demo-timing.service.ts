import { Injectable } from '@nestjs/common';
import { TriggerRule } from '@prisma/client';

export interface DemoSendDay {
  day: number;
  copy: string;
}

/**
 * Maps each TriggerRule to the typical day-offset at which the lifecycle email
 * would be sent, plus a short human-readable description shown in the demo UI.
 *
 * Using Record<TriggerRule, DemoSendDay> forces an exhaustive mapping —
 * adding a new TriggerRule to the Prisma enum will produce a compile error here
 * rather than a silent runtime gap.
 */
const MAP: Record<TriggerRule, DemoSendDay> = {
  // Welcome — fires the moment a new user completes signup.
  welcome: { day: 0, copy: 'sends immediately when they sign up' },

  // Onboarding stall — user went quiet 3 days into onboarding without finishing.
  onboarding_stall: { day: 3, copy: 'sends ~3 days after they go quiet in onboarding' },

  // Activation nudge — no activation event 2 days post-signup; targets the gap.
  activation_nudge: {
    day: 2,
    copy: "sends ~2 days after signup if they haven't hit the activation moment",
  },

  // Conversion push — trial day 7 is the inflection point for paid conversion.
  conversion_push: { day: 7, copy: 'sends ~7 days into the trial to push conversion' },

  // At-risk winback — 14 days of inactivity signals churn risk.
  at_risk_winback: { day: 14, copy: 'sends after ~14 days of inactivity' },

  // Churned reactivation — 30 days after confirmed churn; cold re-engagement.
  churned_reactivation: { day: 30, copy: 'sends ~30 days after they churn' },

  // Trial expiring — ~2 days before end of a 14-day trial (day 12).
  trial_expiring: { day: 12, copy: 'sends ~2 days before the trial ends' },

  // Payment failed — transactional urgency; send immediately after the failure.
  payment_failed: { day: 0, copy: 'sends right after a failed payment' },

  // Plan limit upsell — triggered the moment the user bumps into a hard limit.
  plan_limit_upsell: { day: 0, copy: 'sends when they hit a plan limit' },

  // Renewal reminder — ~7 days before a 30-day renewal (day 23).
  renewal_reminder: { day: 23, copy: 'sends ~7 days before renewal' },

  // Custom segment — arbitrary audience; conservative 1-day grace period.
  custom_segment: { day: 1, copy: 'sends ~1 day after they enter the segment' },
};

@Injectable()
export class DemoTimingService {
  sendDayFor(triggerRule: TriggerRule): DemoSendDay {
    return MAP[triggerRule];
  }
}
