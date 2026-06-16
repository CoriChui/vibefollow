import type { GeneratedSlots } from './component-data-generator.service.js';

export const STARTER_MOMENTS = ['welcome', 'onboarding_stall', 'trial_expiring'] as const;
export type StarterMoment = (typeof STARTER_MOMENTS)[number];

/** Appended to the generator's user prompt so Haiku writes moment-appropriate copy. */
export function momentInstruction(moment: StarterMoment): string {
  switch (moment) {
    case 'welcome':
      return 'This email greets a brand-new signup. Warm, get-your-first-win tone; one clear next step into the product.';
    case 'onboarding_stall':
      return 'This email nudges a user stuck mid-onboarding (signed up, has not activated). Helpful, low-pressure; remove the blocker, point at the one action that unlocks value.';
    case 'trial_expiring':
      return 'This email reaches a trial user whose trial ends within ~48h and who has not converted. Urgency without pushiness; remind them of momentum/value and prompt the upgrade.';
  }
}

/** Brand-agnostic-but-solid copy used when generation fails or times out. */
export function fallbackSlotsFor(moment: StarterMoment): GeneratedSlots {
  const base = (
    subjects: [string, string, string],
    paras: string[],
    ctaLabel: string,
  ): GeneratedSlots => ({
    subjectSamples: subjects,
    preheader: paras[0].slice(0, 110),
    title: subjects[0],
    greeting: 'Hi {{first_name}},',
    bodyParagraphs: paras,
    ctaLabel,
    ctaUrl: '', // empty sentinel — rewriteCompositionCtaUrls resolves to project homepageUrl at render time
    signatureName: 'The team',
  });
  switch (moment) {
    case 'welcome':
      return base(
        ['Welcome — let’s get your first win', 'You’re in. Here’s step one.', 'Welcome aboard'],
        [
          'Thanks for signing up — we’re glad you’re here.',
          'Here’s the fastest way to get value today.',
        ],
        'Get started',
      );
    case 'onboarding_stall':
      return base(
        [
          'One step from value, {{first_name}}',
          'Stuck? Here’s the fast path',
          'Let’s finish your setup',
        ],
        [
          'You’re almost set up — one small step unlocks the good part.',
          'It takes a minute; here’s exactly what to do.',
        ],
        'Finish setup',
      );
    case 'trial_expiring':
      return base(
        ['Your trial ends soon — keep your momentum', '2 days left', 'Don’t lose your progress'],
        [
          'Your trial is ending soon and you’ve started to see what’s possible.',
          'Upgrade now to keep everything running without interruption.',
        ],
        'Upgrade',
      );
  }
}
