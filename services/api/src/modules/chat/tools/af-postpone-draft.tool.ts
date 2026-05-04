/**
 * af_postpone_draft tool
 *
 * Postpone a pending draft by a number of hours, respecting quiet-hours config.
 * Delegates to DraftActionsService.postpone().
 * Destructive: true | ConfirmationRequired: true | Scopes: ['drafts:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afPostponeDraftTool = defineTool({
  name: 'af_postpone_draft',
  description:
    'Postpone a pending draft by N hours, recomputing the deadline to respect quiet hours. ' +
    'Transition: pending → postponed.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['drafts:write'] as const,
  inputSchema: z.object({
    draftId: z.string().uuid().describe('UUID of the draft to postpone'),
    hours: z.number().int().min(1).max(72).describe('Number of hours to postpone by (1–72)'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { drafts, agentActionWriter, prisma } = services;

    if (!drafts) throw new Error('drafts service is required');
    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');

    const { draftId, hours } = args;

    const result = await agentActionWriter.execute({
      surface: 'in_app_chat',
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_postpone_draft',
      args: { ...args },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: async (tx) => {
        const draft = await tx.draft.findUnique({
          where: { id: draftId },
          select: { id: true, status: true, deadlineAt: true },
        });
        return {
          id: draft?.id ?? draftId,
          status: draft?.status ?? null,
          deadlineAt: draft?.deadlineAt?.toISOString() ?? null,
        };
      },
      mutator: async (_tx, _before) => {
        const updated = await drafts.postpone(ctx.founderId, draftId, { hours });
        return {
          id: updated.id,
          status: updated.status,
          deadlineAt: updated.deadlineAt?.toISOString() ?? null,
          postponedAt: updated.postponedAt?.toISOString() ?? null,
        };
      },
    });

    const after = result.after as { status: string; deadlineAt: string | null };
    return {
      draftId,
      status: after.status,
      newDeadlineAt: after.deadlineAt,
      agentActionId: result.agentActionId,
    };
  },
});
