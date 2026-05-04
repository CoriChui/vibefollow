/**
 * af_approve_draft tool (MCP transport-layer definition)
 *
 * Schema must stay in parity with:
 *   services/api/src/modules/chat/tools/af-approve-draft.tool.ts
 *
 * The handler is never called directly — the MCP bootstrap uses the
 * loopback HTTP client to dispatch to the API.
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';

export const afApproveDraftTool = defineTool({
  name: 'af_approve_draft',
  description:
    'Approve a pending or edited draft. The draft will be sent at its scheduled deadline. ' +
    'Idempotent if already approved. Transition: pending|edited → approved.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['drafts:write'] as const,
  inputSchema: z.object({
    draftId: z.string().uuid().describe('UUID of the draft to approve'),
  }),
  handler: () => {
    return Promise.reject(
      new Error('Loopback: this handler is never called in MCP transport mode'),
    );
  },
});
