/**
 * af_pause_project tool
 *
 * Pause all follow-up sends for the current project by setting status = 'paused_manual'.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['projects:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import { ProjectStatus } from '@prisma/client';
import type { ChatToolServices } from '../chat.types.js';

export const afPauseProjectTool = defineTool({
  name: 'af_pause_project',
  description:
    'Pause all outbound emails for the current project by setting project status to paused_manual. ' +
    'No new drafts will auto-send until the project is resumed.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['projects:write'] as const,
  inputSchema: z.object({
    reason: z.string().max(255).optional().describe('Optional reason for pausing (for audit log)'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { agentActionWriter, prisma } = services;

    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');

    const result = await agentActionWriter.execute({
      surface: 'in_app_chat',
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_pause_project',
      args: { ...args },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: async (tx) => {
        const project = await tx.project.findFirst({
          where: { id: ctx.projectId, founderId: ctx.founderId },
          select: { id: true, status: true },
        });
        if (!project) {
          throw new Error(`Project ${ctx.projectId} not found or not owned by founder`);
        }
        return { id: project.id, status: project.status };
      },
      mutator: async (tx, _before) => {
        const updated = await tx.project.update({
          where: { id: ctx.projectId },
          data: { status: ProjectStatus.paused_manual },
        });
        return { id: updated.id, status: updated.status };
      },
    });

    return {
      projectId: ctx.projectId,
      status: (result.after as { status: string }).status,
      agentActionId: result.agentActionId,
    };
  },
});
