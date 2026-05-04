/**
 * af_apply_template_patch tool
 *
 * Apply a previously-proposed template refinement. Writes a new TemplateVersion
 * + TemplateEdit row. Requires a confirmation token. Use af_propose_template_patch
 * first to preview the change.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['templates:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afApplyTemplatePatchTool = defineTool({
  name: 'af_apply_template_patch',
  description:
    'Apply a previously-proposed template refinement. Writes a new TemplateVersion + ' +
    'TemplateEdit row. Requires a confirmation token. ' +
    'Use af_propose_template_patch first to preview.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['templates:write'] as const,
  inputSchema: z.object({
    templateId: z.string().uuid().describe('UUID of the template to patch'),
    phrase: z.string().min(1).max(500).describe('Natural-language vibe phrase used for the patch'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { templatePatch, agentActionWriter, prisma } = services;

    if (!templatePatch) throw new Error('templatePatch service not wired');
    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');

    const { templateId, phrase } = args;
    const surface = ctx.executorKind === 'mcp' ? ('mcp_stdio' as const) : ('in_app_chat' as const);

    const result = await agentActionWriter.execute({
      surface,
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_apply_template_patch',
      args: { ...args },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: async (tx) => {
        const head = await tx.templateVersion.findFirst({
          where: { templateId },
          orderBy: { version: 'desc' },
          select: { id: true, version: true },
        });
        return {
          templateId,
          headVersionId: head?.id ?? null,
          headVersion: head?.version ?? null,
        };
      },
      mutator: async (_tx, _before) => {
        return templatePatch.apply({
          projectId: ctx.projectId,
          templateId,
          phrase,
          founderId: ctx.founderId,
          agentActionId: null,
        });
      },
    });

    const applyResult = result.after;

    return {
      templateId: applyResult.templateId,
      newVersionId: applyResult.newVersionId,
      parentVersionId: applyResult.parentVersionId,
      agentActionId: result.agentActionId,
    };
  },
});
