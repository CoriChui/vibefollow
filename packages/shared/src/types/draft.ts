import { z } from 'zod';

export const DraftStatus = z.enum([
  'pending',
  'approved',
  'edited',
  'auto_sent',
  'postponed',
  'skipped',
  'escalated',
  'expired',
]);

export type DraftStatus = z.infer<typeof DraftStatus>;

export const FrequencyPreset = z.enum(['lite', 'balanced', 'aggressive']);

export type FrequencyPreset = z.infer<typeof FrequencyPreset>;

export const TriggerRule = z.enum([
  'welcome',
  'onboarding_stall',
  'activation_nudge',
  'feature_highlight',
  'at_risk_winback',
  'churned_reactivation',
  'trial_expiring',
  'upsell_ready',
]);

export type TriggerRule = z.infer<typeof TriggerRule>;
