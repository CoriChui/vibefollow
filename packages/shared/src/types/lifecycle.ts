import { z } from 'zod';

export const LifecycleStage = z.enum([
  'signed_up',
  'onboarding',
  'activated',
  'converted',
  'at_risk',
  'churned',
  'unsubscribed',
]);

export type LifecycleStage = z.infer<typeof LifecycleStage>;
