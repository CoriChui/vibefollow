import type { StarterMoment } from '@/lib/starter-emails-client';

export const MOMENT_ORDER: StarterMoment[] = ['welcome', 'onboarding_stall', 'trial_expiring'];

export const MOMENT_META: Record<StarterMoment, { eyebrow: string }> = {
  welcome: { eyebrow: 'When someone signs up' },
  onboarding_stall: { eyebrow: 'Stuck in onboarding' },
  trial_expiring: { eyebrow: 'Trial ending' },
};
