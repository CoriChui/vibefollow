import { z } from 'zod';

export const LifecycleStage = z.enum([
  'signed_up',
  'onboarding',
  'trial',
  'activated',
  'converted',
  'past_due',
  'at_risk',
  'cancelled',
  'churned',
  'unsubscribed',
]);

export type LifecycleStage = z.infer<typeof LifecycleStage>;
