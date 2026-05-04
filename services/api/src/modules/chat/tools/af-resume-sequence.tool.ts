/**
 * af_resume_sequence tool
 *
 * Resumes a paused Sequence (paused → active).
 * Sets nextSendAt=now() for all paused enrollments, resuming from their current step.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['sequences:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afResumeSequenceTool = defineTool({
  name: 'af_resume_sequence',
  description:
    'Resume a paused Sequence. Sets nextSendAt=now for all paused enrollments. ' +
    'Enrollments continue from their currentStep (no step is skipped).',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['sequences:write'] as const,
  inputSchema: z.object({
    sequenceId: z.string().uuid().describe('UUID of the Sequence to resume'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { agentActionWriter, sequencesService } = services;

    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!sequencesService) throw new Error('sequencesService is required');

    const surface = ctx.executorKind === 'mcp' ? ('mcp_stdio' as const) : ('in_app_chat' as const);

    const result = await agentActionWriter.execute({
      surface,
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_resume_sequence',
      args: { sequenceId: args.sequenceId },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: (_tx) => Promise.resolve(null),
      mutator: async (_tx) => {
        await sequencesService.resume(ctx.projectId, ctx.founderId, args.sequenceId);
        return { status: 'active', sequenceId: args.sequenceId };
      },
    });

    return {
      status: result.after.status,
      sequenceId: result.after.sequenceId,
      agentActionId: result.agentActionId,
    };
  },
});
