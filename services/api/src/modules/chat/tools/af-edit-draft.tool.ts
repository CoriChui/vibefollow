/**
 * af_edit_draft tool
 *
 * Edit the subject, body, or CTA of a pending/approved draft.
 * Delegates to DraftActionsService.edit() which writes a DraftEditAudit row.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['drafts:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afEditDraftTool = defineTool({
  name: 'af_edit_draft',
  description:
    'Edit the subject, body HTML, body text, or CTA of a pending or approved draft. ' +
    'At least one field must be provided. Transition: pending|approved → edited. ' +
    'Call this IMMEDIATELY when the founder names a draftId AND describes a content change ' +
    '(e.g. "in draft <UUID>, rewrite the opening paragraph"). Do NOT call af_list_drafts first ' +
    'when the draftId is already in the request.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['drafts:write'] as const,
  inputSchema: z.object({
    draftId: z.string().uuid().describe('UUID of the draft to edit'),
    subject: z.string().optional().describe('New email subject line'),
    bodyHtml: z.string().optional().describe('New HTML body'),
    bodyText: z.string().optional().describe('New plain-text body'),
    ctaText: z.string().optional().describe('New CTA button text'),
    ctaUrl: z.string().optional().describe('New CTA button URL'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { drafts, agentActionWriter, prisma } = services;

    if (!drafts) throw new Error('drafts service is required');
    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');

    const { draftId, ...editFields } = args;

    const result = await agentActionWriter.execute({
      surface: 'in_app_chat',
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_edit_draft',
      args: { ...args },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: async (tx) => {
        const draft = await tx.draft.findUnique({
          where: { id: draftId },
          select: {
            id: true,
            status: true,
            subject: true,
            bodyHtml: true,
            bodyText: true,
            ctaText: true,
            ctaUrl: true,
          },
        });
        return draft ?? { id: draftId, status: null };
      },
      mutator: async (_tx, _before) => {
        // DraftActionsService.edit uses its own internal transaction for DraftEditAudit.
        // We call it directly here; the AgentAction wraps the external behavior.
        const updated = await drafts.edit(ctx.founderId, draftId, editFields);
        return {
          id: updated.id,
          status: updated.status,
          subject: updated.subject,
          editedAt: updated.editedAt?.toISOString() ?? null,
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
