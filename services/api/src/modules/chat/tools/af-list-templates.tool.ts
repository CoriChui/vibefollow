/**
 * af_list_templates tool
 *
 * Returns all email Templates for the current project, with id, name, vibe,
 * default flag, and the captured brand snapshot. Read-only. No confirmation.
 *
 * Useful for the agent to answer "how many templates do I have?" or to look
 * up a template ID before calling af_propose_template_patch /
 * af_revert_template_to_version.
 *
 * Destructive: false | ConfirmationRequired: false | Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afListTemplatesTool = defineTool({
  name: 'af_list_templates',
  description:
    'List all email templates for the current project. ' +
    'Returns id, name, isDefault flag, status, vibe, and the brand colour palette ' +
    'for each. Use this before any af_propose_template_patch / af_revert_template_to_version ' +
    'call so the agent has a valid templateId to operate on, or to answer ' +
    'questions about how many templates exist and which one is the default.',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({}),
  handler: async (_args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { prisma } = services;

    if (!prisma) throw new Error('prisma is required');

    const templates = await prisma.template.findMany({
      where: { projectId: ctx.projectId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        name: true,
        status: true,
        isDefault: true,
        brandSnapshot: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return {
      total: templates.length,
      templates: templates.map((t) => {
        const snapshot = t.brandSnapshot as Record<string, unknown> | null;
        return {
          templateId: t.id,
          name: t.name,
          status: t.status,
          isDefault: t.isDefault,
          vibe: (snapshot?.vibe as string | undefined) ?? null,
          palette:
            snapshot != null
              ? {
                  primary: (snapshot.primary as string | undefined) ?? null,
                  secondary: (snapshot.secondary as string | undefined) ?? null,
                  accent: (snapshot.accent as string | undefined) ?? null,
                  neutral: (snapshot.neutral as string | undefined) ?? null,
                }
              : null,
          createdAt: t.createdAt.toISOString(),
          updatedAt: t.updatedAt.toISOString(),
        };
      }),
    };
  },
});
