/**
 * CreateSession DTO — body for POST /api/chat/sessions
 *
 * Fields:
 *   projectId — UUID of the project to bind the session to
 */

import { z } from 'zod';

export const CreateSessionSchema = z.object({
  projectId: z.string().uuid(),
});

export type CreateSessionDto = z.infer<typeof CreateSessionSchema>;
