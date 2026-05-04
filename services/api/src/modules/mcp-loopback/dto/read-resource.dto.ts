import { z } from 'zod';

export const ReadResourceDtoSchema = z.object({
  uri: z.string().startsWith('af://'),
});

export type ReadResourceDto = z.infer<typeof ReadResourceDtoSchema>;
