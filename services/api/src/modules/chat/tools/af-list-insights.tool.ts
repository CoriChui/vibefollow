/**
 * af_list_insights tool
 *
 * Returns the AI-flagged Insights for the active project — same ones rendered
 * on the dashboard's § 03 Insights surface. Each insight has a kind (e.g.
 * drafts_bouncing, dkim_blocking, rules_no_matches), severity, title, body,
 * and optional action.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afListInsightsTool = defineTool({
  name: 'af_list_insights',
  description:
    'List the current AI-flagged insights for the active project — the same urgent / ' +
    'recommendation cards rendered on the dashboard. Use for "what does the AI want me to ' +
    'look at" / "anything broken right now" / "show me today\'s flagged items".',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({}),
  handler: async (_args, ctx) => {
    const services = ctx.services as ChatToolServices;
    if (!services.insightsService) {
      throw new Error('insightsService not wired into ChatToolServices');
    }
    const insights = await services.insightsService.forProject(ctx.projectId);
    return {
      total: insights.length,
      insights,
    };
  },
});
