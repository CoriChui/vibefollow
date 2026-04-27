import { z } from 'zod';

export const SuppressionStatus = z.enum(['hard_bounce', 'unsubscribe', 'complaint', 'manual']);

export type SuppressionStatus = z.infer<typeof SuppressionStatus>;
