/**
 * af_revoke_api_key tool
 *
 * Revoke an API key (ingest or MCP) by ID.
 * Delegates to ApiKeyService.revoke().
 * Destructive: true | ConfirmationRequired: true | Scopes: ['api_keys:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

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
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { apiKeys, agentActionWriter, prisma } = services;

    if (!apiKeys) throw new Error('apiKeys service is required');
    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');

    const { apiKeyId } = args;

    const result = await agentActionWriter.execute({
      surface: 'in_app_chat',
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_revoke_api_key',
      args: { ...args },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: async (tx) => {
        const key = await tx.apiKey.findFirst({
          where: { id: apiKeyId, projectId: ctx.projectId },
          select: { id: true, name: true, status: true, keyType: true },
        });
        return key ?? { id: apiKeyId, name: null, status: null, keyType: null };
      },
      mutator: async (_tx, _before) => {
        await apiKeys.revoke(ctx.projectId, apiKeyId);
        return { id: apiKeyId, status: 'revoked', revokedAt: new Date().toISOString() };
      },
    });

    return {
      apiKeyId,
      status: 'revoked',
      agentActionId: result.agentActionId,
    };
  },
});
