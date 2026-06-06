import type { StarterMoment } from '@/lib/starter-emails-client';

export const MOMENT_ORDER: StarterMoment[] = ['welcome', 'onboarding_stall', 'trial_expiring'];

export const MOMENT_META: Record<StarterMoment, { eyebrow: string; sendLabel: string }> = {
  welcome: { eyebrow: 'When someone signs up', sendLabel: 'Send me the welcome' },
  onboarding_stall: { eyebrow: 'Stuck in onboarding', sendLabel: 'Send me the nudge' },
  trial_expiring: { eyebrow: 'Trial ending', sendLabel: 'Send me the upgrade nudge' },
};
