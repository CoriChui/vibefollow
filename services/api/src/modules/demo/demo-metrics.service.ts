import { Injectable } from '@nestjs/common';
import { TriggerRule } from '@prisma/client';

export interface DemoEstimate {
  openRatePct: number;
  ctaRatePct: number;
  basis: string;
}

interface Benchmark {
  open: number;
  cta: number;
}

/**
 * Industry lifecycle-email benchmarks used as estimate anchors.
 * Sources: Customer.io State of Subscriptions, Klaviyo Benchmark Report,
 * Campaign Monitor Email Marketing Industry Report.
 * Values reflect typical B2B SaaS lifecycle open / CTA rates (%).
 */
const BASE: Record<TriggerRule, Benchmark> = {
  // Welcome emails consistently achieve the highest open rates in lifecycle marketing.
  welcome: { open: 57, cta: 4.5 },

  // Onboarding stall — user still warm but losing momentum; mid-range open.
  onboarding_stall: { open: 42, cta: 3.5 },

  // Activation nudge — targeted at a specific in-app gap; engaged segment.
  activation_nudge: { open: 40, cta: 3.8 },

  // Conversion push — trial-to-paid moment; high intent, slightly lower open than welcome.
  conversion_push: { open: 38, cta: 4.0 },

  // At-risk winback — engagement declining; lower open because inbox fatigue.
  at_risk_winback: { open: 29, cta: 2.5 },

  // Churned reactivation — cold audience; open similar to winback or lower.
  churned_reactivation: { open: 26, cta: 2.0 },

  // Trial expiring — urgency drives above-average open for the lifecycle stage.
  trial_expiring: { open: 45, cta: 4.2 },

  // Payment failed — high deliverability concern but recipients open to fix it.
  payment_failed: { open: 50, cta: 5.0 },

  // Plan limit upsell — user hit a wall; motivation is high when relevant.
  plan_limit_upsell: { open: 36, cta: 3.8 },

  // Renewal reminder — transactional feel; moderate open, action-oriented.
  renewal_reminder: { open: 44, cta: 4.0 },

  // Custom segment — unknown audience; use conservative industry mid-point.
  custom_segment: { open: 32, cta: 3.0 },
};

/** Spam / shouting signals that indicate a low-quality subject line. */
const SPAM_PATTERN = /\bfree\b|winner|act now|\$\$\$|!!!/i;

/** Urgency words that can modestly lift CTA rate. */
const URGENCY_PATTERN = /today|now|expir|last chance/i;

/** A capitalized word that looks like a first name or a merge-tag placeholder. */
const PERSONALIZATION_PATTERN = /\b[A-Z][a-z]{1,}\b|\{first_name\}|\{\{first_name\}\}/;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

@Injectable()
export class DemoMetricsService {
  estimate(input: { triggerRule: TriggerRule; subject: string; bodyText: string }): DemoEstimate {
    const { triggerRule, subject, bodyText } = input;
    const base = BASE[triggerRule];

    // ── Open-rate heuristic deltas ────────────────────────────────────────
    let openDelta = 0;
    const factors: string[] = [];

    // Subject length: sweet spot 28–55 chars lifts engagement.
    const subjectLen = subject.length;
    if (subjectLen >= 28 && subjectLen <= 55) {
      openDelta += 3;
      factors.push('subject length');
    } else if (subjectLen < 15 || subjectLen > 75) {
      openDelta -= 5;
      factors.push('subject length');
    } else {
      factors.push('subject length');
    }

    // Personalization signal in subject (first-name-like token or merge tag).
    if (PERSONALIZATION_PATTERN.test(subject)) {
      openDelta += 4;
      factors.push('personalization');
    }

    // Spam / shouty signals drag open rate down.
    const upperCount = (subject.match(/[A-Z]/g) ?? []).length;
    const upperFraction = subject.length > 0 ? upperCount / subject.length : 0;
    const isSpammy = SPAM_PATTERN.test(subject) || upperFraction > 0.4;
    if (isSpammy) {
      openDelta -= 10;
      factors.push('spam signals');
    }

    // ── CTA-rate heuristic deltas ─────────────────────────────────────────
    let ctaDelta = 0;

    // Body length sanity: too short or very long both hurt completion.
    const bodyLen = bodyText.length;
    if (bodyLen >= 20 && bodyLen <= 1200) {
      ctaDelta += 0.3;
    }

    // Urgency words modestly lift CTA rate.
    if (URGENCY_PATTERN.test(subject) || URGENCY_PATTERN.test(bodyText)) {
      ctaDelta += 0.4;
      if (!factors.includes('urgency')) factors.push('urgency');
    }

    // ── Apply, clamp, round ───────────────────────────────────────────────
    const rawOpen = base.open + openDelta;
    const rawCta = base.cta + ctaDelta;

    const openRatePct = clamp(Math.round(rawOpen), 15, 70);
    const ctaRatePct = clamp(Math.round(rawCta * 10) / 10, 0.5, 8);

    const factorList = [...new Set(factors)].join(', ');
    const basis = `Estimated from ${triggerRule} lifecycle benchmarks, adjusted for ${factorList}.`;

    return { openRatePct, ctaRatePct, basis };
  }
}
