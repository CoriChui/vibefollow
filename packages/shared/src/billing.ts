/**
 * Billing constants shared between the API + web app.
 *
 * Source of truth for tier limits, displayed prices, and the soft-throttle
 * ratio. Anything pricing-related that has to be read from both the
 * trigger-rules cron AND the React pricing page should live here.
 */

import { z } from 'zod';

/**
 * Canonical plan tiers. Mirrors the `plan` enum in prisma/schema.prisma —
 * kept in sync by hand; both have the same 5 values in the same order.
 */
export const PLANS = ['trial', 'startup', 'growing', 'scale', 'enterprise'] as const;
export type Plan = (typeof PLANS)[number];
export const PlanSchema = z.enum(PLANS);

export interface PlanLimits {
  /**
   * Max active nurtured users per billing cycle. `Infinity` for enterprise.
   * Enforced by the soft-throttle gate at SOFT_THROTTLE_RATIO * activeNurturedUsers.
   */
  activeNurturedUsers: number;
  /** Max number of Projects the founder can run. `Infinity` for enterprise. */
  projects: number;
}

/**
 * Tier limits. The `trial` tier matches Startup so trial users get a
 * representative experience. Enterprise is uncapped — gated only by
 * manual founder agreement.
 */
export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  trial: { activeNurturedUsers: 500, projects: 1 },
  startup: { activeNurturedUsers: 500, projects: 1 },
  growing: { activeNurturedUsers: 2_000, projects: 3 },
  scale: { activeNurturedUsers: 8_000, projects: 10 },
  enterprise: { activeNurturedUsers: Number.POSITIVE_INFINITY, projects: Number.POSITIVE_INFINITY },
};

/**
 * Displayed prices (monthly USD). Annual is computed at display time as
 * `monthly * 12 * (1 - ANNUAL_DISCOUNT)` so a single source of truth.
 */
export const PLAN_PRICES_MONTHLY_USD: Record<Plan, number | null> = {
  trial: 0,
  startup: 49,
  growing: 199,
  scale: 449,
  enterprise: null,
};

/** 25% off when billed yearly. */
export const ANNUAL_DISCOUNT = 0.25;

/**
 * Soft-throttle ratio (Phase 2). We keep nurturing up to 110% of the tier
 * cap; above that, the trigger-rules cron skips new-user intake until the
 * next billing cycle or until the founder upgrades.
 */
export const SOFT_THROTTLE_RATIO = 1.1;

/** Trial length in days. Mentioned on the pricing page; gated at Phase 2. */
export const TRIAL_DAYS = 14;

/**
 * Per-project hourly send budget, by plan tier.
 *
 * Bounds the deadline-cron's per-tick `auto_sent` count to protect Postmark
 * sender reputation. Composed (in compute-budget.ts) with the per-domain
 * Postmark warmup curve (caps to a lower number during weeks 1-3 after
 * dkim_verified) and the dynamic bounce/complaint multiplier (halves on
 * 5%+ bounce, pauses on 8%+).
 *
 * Trial keeps the original 20/h floor — new domain, no track record.
 * Each higher tier ≈4× the previous, mirroring the activeNurturedUsers
 * ratios. Enterprise high enough that the cap is effectively contractual,
 * not engine-imposed.
 */
export const PLAN_HOURLY_SEND_BUDGET: Record<Plan, number> = {
  trial: 20,
  startup: 50,
  growing: 200,
  scale: 500,
  enterprise: 2000,
};

/** Money-back guarantee window in days. Operational — not auto-enforced. */
export const MONEY_BACK_GUARANTEE_DAYS = 30;

/**
 * Per-plan feature capabilities.
 *
 * Multi-step **Sequences** are per-user by design (one Claude generation per
 * step per recipient), so they are a paid feature. Trial projects skip
 * sequence enrollment and fall through to the cheap cohort draft path
 * (one body + per-recipient openers). Extend this map for any future
 * tier-gated capability.
 *
 * The **per-user Sonnet** draft strategy (`per_user_sonnet`) is likewise a
 * paid feature: one Sonnet call per recipient is the highest-cost engine.
 * Trial projects are forced onto the cohort engines at resolution time, so a
 * trial — or a downgraded paid account — that still has
 * `draftGenerationStrategy='per_user_sonnet'` saved is treated as cohort with
 * no migration needed.
 */
export interface PlanFeatures {
  /** Whether multi-step Sequences may be enrolled for this plan. */
  sequences: boolean;
  /** Whether the per-user Sonnet draft strategy may be used for this plan. */
  perUserStrategy: boolean;
}

export const PLAN_FEATURES: Record<Plan, PlanFeatures> = {
  trial: { sequences: false, perUserStrategy: false },
  startup: { sequences: true, perUserStrategy: true },
  growing: { sequences: true, perUserStrategy: true },
  scale: { sequences: true, perUserStrategy: true },
  enterprise: { sequences: true, perUserStrategy: true },
};

/**
 * Whether the given plan may enroll users into multi-step Sequences.
 * Trials cannot — they fall through to the cohort draft path.
 */
export function planAllowsSequences(plan: Plan): boolean {
  return PLAN_FEATURES[plan].sequences;
}

/**
 * Whether the given plan may use the per-user Sonnet draft strategy
 * (`per_user_sonnet`). Trials cannot — they are forced onto a cohort engine
 * at resolution time.
 */
export function planAllowsPerUserStrategy(plan: Plan): boolean {
  return PLAN_FEATURES[plan].perUserStrategy;
}

/**
 * Human-friendly tier metadata for rendering the pricing page. The web app
 * imports this directly so any tier change only needs to be made once here.
 */
export interface PlanCard {
  plan: Plan;
  name: string;
  tagline: string;
  monthlyPrice: number | null;
  annualPriceMonthly: number | null;
  limit: string;
  estimatedEmails: string;
  features: string[];
  bestFor: string;
  highlighted: boolean;
}

export const PLAN_CARDS: readonly PlanCard[] = [
  {
    plan: 'startup',
    name: 'Startup',
    tagline: 'For indie founders and early-stage SaaS.',
    monthlyPrice: 49,
    annualPriceMonthly: 37,
    limit: 'Up to 500 active trials/month',
    estimatedEmails: '~2,500 personalised emails',
    features: [
      'Connect via webhook (no OAuth required)',
      'Email reply handling',
      'Voice training from your past emails',
      'Live dashboard',
    ],
    bestFor: 'Indie SaaS, solopreneurs, early-stage tools',
    highlighted: true,
  },
  {
    plan: 'growing',
    name: 'Growing',
    tagline: 'For SaaS with consistent trial volume.',
    monthlyPrice: 199,
    annualPriceMonthly: 149,
    limit: 'Up to 2,000 active trials/month',
    estimatedEmails: '~10,000 personalised emails',
    features: [
      'Everything in Startup, plus:',
      'Multi-product support (up to 3 SaaS)',
      'Custom email templates',
      'A/B subject line optimisation',
      'Priority support',
    ],
    bestFor: 'Growing SaaS with consistent trial volume',
    highlighted: false,
  },
  {
    plan: 'scale',
    name: 'Scale',
    tagline: 'For funded SaaS and multi-product portfolios.',
    monthlyPrice: 449,
    annualPriceMonthly: 336,
    limit: 'Up to 8,000 active trials/month',
    estimatedEmails: '~40,000 personalised emails',
    features: [
      'Everything in Growing, plus:',
      'Multi-product support (up to 10 SaaS)',
      'Slack/Discord integrations',
      'Custom voice fine-tuning',
      'Dedicated success contact',
      'API access',
    ],
    bestFor: 'Funded SaaS, multi-product portfolios',
    highlighted: false,
  },
];
