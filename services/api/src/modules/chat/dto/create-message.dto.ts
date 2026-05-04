/**
 * CreateMessage DTO — body for POST /api/chat/sessions/:id/messages
 *
 * Fields:
 *   text        — the user's message text (1–8000 chars)
 *   pageContext — discriminated union describing the page context
 */

import { z } from 'zod';
import { PageContextSchema } from './page-context.dto.js';

export const CreateMessageSchema = z.object({
  text: z.string().min(1).max(8000),
  pageContext: PageContextSchema,
});

export type CreateMessageDto = z.infer<typeof CreateMessageSchema>;
