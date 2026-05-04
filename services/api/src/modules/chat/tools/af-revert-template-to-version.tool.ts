/**
 * af_revert_template_to_version tool
 *
 * Revert a template to a specific prior version by creating a new TemplateVersion
 * whose snapshot deep-equals the target. Requires a confirmation token.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['templates:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afRevertTemplateToVersionTool = defineTool({
  name: 'af_revert_template_to_version',
  description:
    'Revert a template to a specific prior version. Creates a new TemplateVersion ' +
    'whose snapshot deep-equals the target. Records an AgentAction with targetVersion ' +
    'for audit. Requires a confirmation token.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['templates:write'] as const,
  inputSchema: z.object({
    templateId: z.string().uuid().describe('UUID of the template to revert'),
    targetVersionId: z.string().uuid().describe('UUID of the TemplateVersion to revert to'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { templatePatch, agentActionWriter, prisma } = services;

    if (!templatePatch) throw new Error('templatePatch service not wired');
    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');

    const { templateId, targetVersionId } = args;
    const surface = ctx.executorKind === 'mcp' ? ('mcp_stdio' as const) : ('in_app_chat' as const);

    const result = await agentActionWriter.execute({
      surface,
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_revert_template_to_version',
      args: { ...args, targetVersion: targetVersionId },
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
          targetVersionId,
        };
      },
      mutator: async (_tx, _before) => {
        return templatePatch.revertToVersion({
          projectId: ctx.projectId,
          templateId,
          targetVersionId,
          founderId: ctx.founderId,
          agentActionId: null,
        });
      },
    });

    const revertResult = result.after;

    return {
      templateId: revertResult.templateId,
      newVersionId: revertResult.newVersionId,
      parentVersionId: revertResult.parentVersionId,
      agentActionId: result.agentActionId,
    };
  },
});
