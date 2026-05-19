/**
 * af_list_users tool (MCP transport-layer definition)
 *
 * Schema must stay in parity with:
 *   services/api/src/modules/chat/tools/af-list-users.tool.ts
 *
 * The handler is never called directly — the MCP bootstrap uses the
 * loopback HTTP client to dispatch to the API.
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';

// Canonical lifecycle stages. Must stay in lockstep with
// packages/shared/src/types/lifecycle.ts and prisma/schema.prisma's
// lifecycle_stage enum. Inlined here to avoid pulling in
// @ai-revenue-manager/shared as a runtime dep of the MCP package.
const LIFECYCLE_STAGES = [
  'signed_up',
  'onboarding',
  'trial',
  'activated',
  'converted',
  'past_due',
  'at_risk',
  'cancelled',
  'churned',
  'unsubscribed',
] as const;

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
      .enum(LIFECYCLE_STAGES)
      .optional()
      .describe(
        'Filter by lifecycle stage (signed_up / onboarding / trial / activated / converted / past_due / at_risk / cancelled / churned / unsubscribed)',
      ),
    limit: z.coerce.number().int().min(1).max(100).default(20).describe('Max users to return'),
  }),
  handler: () => {
    return Promise.reject(
      new Error('Loopback: this handler is never called in MCP transport mode'),
    );
  },
});
