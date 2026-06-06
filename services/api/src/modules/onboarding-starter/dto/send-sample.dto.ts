import { z } from 'zod';
import { STARTER_MOMENTS } from '../../templates/components/starter-email-moments.js';

export const SendSampleSchema = z.object({ moment: z.enum(STARTER_MOMENTS) });
export type SendSampleDto = z.infer<typeof SendSampleSchema>;
