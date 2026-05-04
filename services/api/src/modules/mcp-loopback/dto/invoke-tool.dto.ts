import { z } from 'zod';

export const InvokeToolDtoSchema = z.object({
  args: z.unknown(),
  idempotencyKey: z.string().optional(),
  confirmationToken: z.string().optional(),
});

export type InvokeToolDto = z.infer<typeof InvokeToolDtoSchema>;
