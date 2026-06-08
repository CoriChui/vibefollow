import { z } from 'zod';

export const StartBackfillSchema = z.object({
  /**
   * If provided (a positive integer), only import customers created within the
   * last N months. If null or omitted, import all customers (all-time).
   */
  backfillMonths: z.number().int().positive().nullable().optional(),
});

export type StartBackfillDto = z.infer<typeof StartBackfillSchema>;
