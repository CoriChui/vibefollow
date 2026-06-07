import { z } from 'zod';

export const ConnectStripeSchema = z.object({
  restrictedKey: z.string().trim().min(1, 'restrictedKey is required'),
});

export type ConnectStripeDto = z.infer<typeof ConnectStripeSchema>;
