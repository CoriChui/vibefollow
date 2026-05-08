/**
 * Per-rule default sequence cadences.
 *
 * Each of the 10 standard trigger rule kinds has a natural multi-touch
 * shape. Welcome + churned_reactivation + plan_limit_upsell + renewal_reminder
 * are single-touch (more taps would be spammy). The rest are 2-3 step
 * sequences with cadences chosen to match how a thoughtful human Revenue
 * Manager would follow up on that lifecycle moment.
 *
 * `delayHours` is interpreted RELATIVE TO THE PREVIOUS STEP'S SEND TIME
 * (or, for step 0, relative to enrollment time). See
 * `sequence-tick.processor.ts:124` and `sequence-enrollment.service.ts:73`
 * for the consumer.
 *
 * Step CONTENT is generated fresh per-fire by the AI engine — these arrays
 * configure CADENCE only, not copy. `templateId` on the seeded steps is
 * null for the same reason; the draft orchestrator selects an appropriate
 * template per step at send time.
 *
 * Auto-attached to every TriggerRuleConfig at project-creation time by
 * `seedDefaultRuleConfigsForProject` so founders get autonomous multi-touch
 * follow-ups by default — no manual "convert rule to sequence" step.
 * Founders who want to customize can edit the sequence in
 * /projects/sequences or via Settings → Targeting → per-rule sequence link.
 */

import type { TriggerRuleKind } from '@prisma/client';

export interface DefaultCadenceStep {
  /** Position in the sequence (0-indexed). */
  position: number;
  /** Hours to wait before this step fires, relative to the previous step. */
  delayHours: number;
}

const CADENCES: Record<Exclude<TriggerRuleKind, 'custom_segment'>, DefaultCadenceStep[]> = {
  // One warm intro. Further nudges become noise.
  welcome: [{ position: 0, delayHours: 0 }],

  // First nudge → helpful tip → last-chance check-in.
  onboarding_stall: [
    { position: 0, delayHours: 0 },
    { position: 1, delayHours: 48 }, // +2d
    { position: 2, delayHours: 96 }, // +4d more = ~6d total
  ],

  // Behavioural reminder + softer follow-up.
  activation_nudge: [
    { position: 0, delayHours: 0 },
    { position: 1, delayHours: 72 }, // +3d
  ],

  // Escalating value-prop → conversion push.
  conversion_push: [
    { position: 0, delayHours: 0 },
    { position: 1, delayHours: 72 }, // +3d
    { position: 2, delayHours: 168 }, // +7d more = ~10d total
  ],

  // Cadence is anchored on trial expiry; first reminder, then 2 d later, then ~1.5 d later.
  trial_expiring: [
    { position: 0, delayHours: 0 },
    { position: 1, delayHours: 48 }, // +2d
    { position: 2, delayHours: 36 }, // +1.5d
  ],

  // Sharp re-engage now; one last chance a week later.
  at_risk_winback: [
    { position: 0, delayHours: 0 },
    { position: 1, delayHours: 168 }, // +7d
  ],

  // Standard dunning cadence: notify → remind → final.
  payment_failed: [
    { position: 0, delayHours: 0 },
    { position: 1, delayHours: 48 }, // +2d
    { position: 2, delayHours: 96 }, // +4d more
  ],

  // Single re-engagement; multi-step would be spam to a churned user.
  churned_reactivation: [{ position: 0, delayHours: 0 }],

  // Upsells lose credibility on repeat.
  plan_limit_upsell: [{ position: 0, delayHours: 0 }],

  // One renewal reminder; cadence relative to the renewal date is implicit
  // in when the rule fires, not in step delays.
  renewal_reminder: [{ position: 0, delayHours: 0 }],
};

/**
 * Returns the default sequence cadence for a given standard rule kind.
 * Caller seeds a Sequence + SequenceStep[] with these delays at project-
 * creation time.
 */
export function defaultCadenceFor(
  kind: Exclude<TriggerRuleKind, 'custom_segment'>,
): DefaultCadenceStep[] {
  return CADENCES[kind];
}

/**
 * Friendly default sequence name. Matches the format the founder sees in
 * /projects/sequences and Settings → Targeting.
 */
export function defaultSequenceNameFor(kind: TriggerRuleKind): string {
  return `${kind.replace(/_/g, ' ')} sequence`;
}
