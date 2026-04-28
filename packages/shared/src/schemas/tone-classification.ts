import { z } from 'zod';

import { ReplyTone } from '../types/reply.js';

export const ToneClassificationSchema = z.object({
  tone: ReplyTone,
  reasoning: z.string().min(1, 'reasoning must not be empty'),
});

export type ToneClassification = z.infer<typeof ToneClassificationSchema>;
