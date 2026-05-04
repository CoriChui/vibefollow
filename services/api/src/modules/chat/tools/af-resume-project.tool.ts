/**
 * af_resume_project tool
 *
 * Resume a manually-paused project by setting status = 'active'.
 * Only resumes projects in 'paused_manual' status — bounce/spam pauses must be
 * resolved through the appropriate support flow.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['projects:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import { ProjectStatus } from '@prisma/client';
import type { ChatToolServices } from '../chat.types.js';

export const afResumeProjectTool = defineTool({
  name: 'af_resume_project',
  description:
    'Resume a manually-paused project, setting status back to active. ' +
    'Only works for projects in paused_manual state. ' +
    'Bounce/spam pauses must be resolved via the support flow.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['projects:write'] as const,
  inputSchema: z.object({}),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { agentActionWriter, prisma } = services;

    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');

    const result = await agentActionWriter.execute({
      surface: 'in_app_chat',
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_resume_project',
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
      mutator: async (tx, before) => {
        const beforeTyped = before as { status: string };
        if (beforeTyped.status !== ProjectStatus.paused_manual) {
          throw new Error(
            `Cannot resume project in status '${beforeTyped.status}'. ` +
              `Only paused_manual projects can be resumed via this tool. ` +
              `Bounce/spam pauses require support intervention.`,
          );
        }
        const updated = await tx.project.update({
          where: { id: ctx.projectId },
          data: { status: ProjectStatus.active },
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
