import { z } from 'zod';

export const DeadlineHoursSchema = z.coerce
  .number()
  .refine((v): v is 1 | 2 | 3 | 4 | 8 | 24 => [1, 2, 3, 4, 8, 24].includes(v), {
    message: 'deadline_hours must be one of {1, 2, 3, 4, 8, 24}',
  });

export type DeadlineHours = z.infer<typeof DeadlineHoursSchema>;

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
  'conversion_push',
  'at_risk_winback',
  'churned_reactivation',
  'trial_expiring',
  'payment_failed',
  'plan_limit_upsell',
  'renewal_reminder',
  'custom_segment',
]);

export type TriggerRule = z.infer<typeof TriggerRule>;
