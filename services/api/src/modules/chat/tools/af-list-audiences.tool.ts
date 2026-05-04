/**
 * af_list_audiences tool
 *
 * Returns up to 50 Audiences for the project sorted by createdAt desc.
 * Read-only. No confirmation required.
 * Destructive: false | ConfirmationRequired: false | Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afListAudiencesTool = defineTool({
  name: 'af_list_audiences',
  description:
    'List saved Audiences for the project (up to 50, sorted by createdAt desc). ' +
    'Returns id, name, cachedCount, cachedAt, createdAt for each.',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({}),
  handler: async (_args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { audiencesService } = services;

    if (!audiencesService) throw new Error('audiencesService is required');

    const audiences = await audiencesService.list({
      projectId: ctx.projectId,
      founderId: ctx.founderId,
    });

    // Return up to 50, sorted by createdAt desc (service already returns desc)
    const sliced = audiences.slice(0, 50);

    return {
      audiences: sliced.map((a) => ({
        audienceId: a.id,
        name: a.name,
        cachedCount: a.cachedCount,
        cachedAt: a.cachedAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
      })),
      total: sliced.length,
    };
  },
});
