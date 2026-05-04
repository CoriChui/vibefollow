/**
 * af_postpone_draft tool (MCP transport-layer definition)
 *
 * Schema must stay in parity with:
 *   services/api/src/modules/chat/tools/af-postpone-draft.tool.ts
 *
 * The handler is never called directly — the MCP bootstrap uses the
 * loopback HTTP client to dispatch to the API.
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';

export const afPostponeDraftTool = defineTool({
  name: 'af_postpone_draft',
  description:
    'Postpone a pending draft by N hours, recomputing the deadline to respect quiet hours. ' +
    'Transition: pending → postponed.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['drafts:write'] as const,
  inputSchema: z.object({
    draftId: z.string().uuid().describe('UUID of the draft to postpone'),
    hours: z.number().int().min(1).max(72).describe('Number of hours to postpone by (1–72)'),
  }),
  handler: () => {
    return Promise.reject(
      new Error('Loopback: this handler is never called in MCP transport mode'),
    );
  },
});
