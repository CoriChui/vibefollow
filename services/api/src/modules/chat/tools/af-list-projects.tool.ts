/**
 * af_list_projects tool
 *
 * Lists every project owned by the current founder — id, name, status,
 * timezone, when each was created. Useful for the agent to answer
 * cross-project questions or surface the project picker conversationally.
 * Read-only.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afListProjectsTool = defineTool({
  name: 'af_list_projects',
  description:
    "List every project the current founder owns. Returns each project's id, name, status " +
    '(active/paused_bounce/paused_spam/paused_manual), timezone, and createdAt. ' +
    'Use for "what projects do I have" / "switch to project X" / "show me all my projects".',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({}),
  handler: async (_args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const prisma = services.prisma;

    const projects = await prisma.project.findMany({
      where: { founderId: ctx.founderId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        name: true,
        status: true,
        timezone: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return {
      total: projects.length,
      activeProjectId: ctx.projectId,
      projects: projects.map((p) => ({
        projectId: p.id,
        name: p.name,
        status: p.status,
        timezone: p.timezone,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
        isActive: p.id === ctx.projectId,
      })),
    };
  },
});
