/**
 * af_list_users tool
 *
 * Lists tracked users for the current project with optional search/filter.
 * Destructive: false | ConfirmationRequired: false | Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afListUsersTool = defineTool({
  name: 'af_list_users',
  description:
    'List tracked users for the current project. Optionally filter by email search or lifecycle stage. Returns rowCount and up to limit users.',
  destructive: false,
  confirmationRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({
    search: z.string().optional().describe('Search by email substring (case-insensitive)'),
    lifecycleStage: z
      .enum([
        'signed_up',
        'onboarding',
        'activated',
        'paying',
        'at_risk',
        'churned',
        'trial',
        'past_due',
        'cancelled',
      ])
      .optional()
      .describe('Filter by lifecycle stage'),
    limit: z.coerce.number().int().min(1).max(100).default(20).describe('Max users to return'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { search, lifecycleStage, limit } = args;

    const result = await services.trackedUsers.listForProject(ctx.projectId, {
      search,
      lifecycleStage: lifecycleStage as Parameters<
        typeof services.trackedUsers.listForProject
      >[1]['lifecycleStage'],
      offset: 0,
      limit,
    });

    return {
      rowCount: result.total,
      users: result.data.map((u) => ({
        id: u.id,
        externalId: u.externalUserId,
        email: u.email,
        lifecycleStage: u.lifecycleStage,
        engagementScore: u.engagementScore,
        lastEventAt: u.lastEventAt?.toISOString() ?? null,
        createdAt: u.createdAt.toISOString(),
      })),
    };
  },
});
