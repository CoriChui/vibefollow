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
