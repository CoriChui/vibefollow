/**
 * ConfirmAction DTO — body for POST /api/chat/sessions/:id/confirmations
 *
 * Fields:
 *   token — the HMAC-signed confirmation token returned in the confirmation_required SSE event
 */

import { z } from 'zod';

export const ConfirmActionSchema = z.object({
  token: z.string().min(1),
});

export type ConfirmActionDto = z.infer<typeof ConfirmActionSchema>;
