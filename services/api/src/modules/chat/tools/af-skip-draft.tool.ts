/**
 * af_skip_draft tool
 *
 * Skip a pending/approved/edited draft — it will not be sent.
 * Delegates to DraftActionsService.skip().
 * Destructive: true | ConfirmationRequired: true | Scopes: ['drafts:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afSkipDraftTool = defineTool({
  name: 'af_skip_draft',
  description:
    'Skip a pending, approved, or edited draft so it will not be sent. ' +
    'Transition: pending|approved|edited → skipped.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['drafts:write'] as const,
  inputSchema: z.object({
    draftId: z.string().uuid().describe('UUID of the draft to skip'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { drafts, agentActionWriter, prisma } = services;

    if (!drafts) throw new Error('drafts service is required');
    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');

    const { draftId } = args;

    const result = await agentActionWriter.execute({
      surface: 'in_app_chat',
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_skip_draft',
      args: { ...args },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: async (tx) => {
        const draft = await tx.draft.findUnique({
          where: { id: draftId },
          select: { id: true, status: true },
        });
        return { id: draft?.id ?? draftId, status: draft?.status ?? null };
      },
      mutator: async (_tx, _before) => {
        const updated = await drafts.skip(ctx.founderId, draftId);
        return {
          id: updated.id,
          status: updated.status,
          skippedAt: updated.skippedAt?.toISOString() ?? null,
        };
      },
    });

    return {
      draftId,
      status: (result.after as { status: string }).status,
      agentActionId: result.agentActionId,
    };
  },
});
