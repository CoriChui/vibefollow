/**
 * af_get_user_profile tool (MCP transport-layer definition)
 *
 * Schema must stay in parity with:
 *   services/api/src/modules/chat/tools/af-get-user-profile.tool.ts
 *
 * The handler is never called directly — the MCP bootstrap uses the
 * loopback HTTP client to dispatch to the API.
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';

export const afGetUserProfileTool = defineTool({
  name: 'af_get_user_profile',
  description:
    'Get a detailed profile and recent events for a tracked user. Provide either userId (internal UUID) or externalId (client-assigned ID).',
  destructive: false,
  confirmationRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({
    userId: z.string().uuid().optional().describe('Internal UUID of the tracked user'),
    externalId: z.string().min(1).optional().describe('External user ID assigned by the client'),
  }),
  handler: () => {
    return Promise.reject(
      new Error('Loopback: this handler is never called in MCP transport mode'),
    );
  },
});
