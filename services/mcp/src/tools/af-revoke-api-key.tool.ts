/**
 * af_revoke_api_key tool (MCP transport-layer definition)
 *
 * Schema must stay in parity with:
 *   services/api/src/modules/chat/tools/af-revoke-api-key.tool.ts
 *
 * The handler is never called directly — the MCP bootstrap uses the
 * loopback HTTP client to dispatch to the API.
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';

export const afRevokeApiKeyTool = defineTool({
  name: 'af_revoke_api_key',
  description:
    'Revoke an API key by its ID. The key will no longer authenticate requests. ' +
    'This action is irreversible — generate a new key after revoking.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['api_keys:write'] as const,
  inputSchema: z.object({
    apiKeyId: z.string().uuid().describe('UUID of the API key to revoke'),
  }),
  handler: () => {
    return Promise.reject(
      new Error('Loopback: this handler is never called in MCP transport mode'),
    );
  },
});
