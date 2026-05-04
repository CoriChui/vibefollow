/**
 * af_pause_project tool (MCP transport-layer definition)
 *
 * Schema must stay in parity with:
 *   services/api/src/modules/chat/tools/af-pause-project.tool.ts
 *
 * The handler is never called directly — the MCP bootstrap uses the
 * loopback HTTP client to dispatch to the API.
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';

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
  handler: () => {
    return Promise.reject(
      new Error('Loopback: this handler is never called in MCP transport mode'),
    );
  },
});
