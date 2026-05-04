/**
 * af_pause_sequence tool
 *
 * Pauses an active Sequence (active → paused).
 * Bulk-nulls nextSendAt on all active enrollments; preserves currentStep.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['sequences:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afPauseSequenceTool = defineTool({
  name: 'af_pause_sequence',
  description:
    'Pause an active Sequence. Stops all pending enrollments from advancing. ' +
    'Preserves currentStep so enrollments resume from where they left off.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['sequences:write'] as const,
  inputSchema: z.object({
    sequenceId: z.string().uuid().describe('UUID of the Sequence to pause'),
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
      toolName: 'af_pause_sequence',
      args: { sequenceId: args.sequenceId },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: (_tx) => Promise.resolve(null),
      mutator: async (_tx) => {
        await sequencesService.pause(ctx.projectId, ctx.founderId, args.sequenceId);
        return { status: 'paused', sequenceId: args.sequenceId };
      },
    });

    return {
      status: result.after.status,
      sequenceId: result.after.sequenceId,
      agentActionId: result.agentActionId,
    };
  },
});
