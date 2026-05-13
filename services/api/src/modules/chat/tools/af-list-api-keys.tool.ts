/**
 * af_list_api_keys tool
 *
 * Returns the project's API keys (and MCP keys) with their last-used + status
 * metadata. SECRET PORTIONS ARE MASKED — only the key prefix + last 4 chars
 * surface to the agent. Read-only.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afListApiKeysTool = defineTool({
  name: 'af_list_api_keys',
  description:
    'List API + MCP keys registered for the project. SECRETS ARE NEVER RETURNED — only the ' +
    "key's prefix (e.g. 'AF_'), last 4 chars, label, scope, lastUsedAt, and revokedAt. Use " +
    'for "is my SDK key still active" / "when was the last time the key was used".',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({
    includeRevoked: z.boolean().optional().default(false),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const prisma = services.prisma;

    const keys = await prisma.apiKey.findMany({
      where: {
        projectId: ctx.projectId,
        ...(args.includeRevoked ? {} : { revokedAt: null }),
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      total: keys.length,
      keys: keys.map((k) => ({
        apiKeyId: k.id,
        name: k.name,
        keyType: k.keyType,
        last4: k.last4,
        status: k.status,
        scopes: k.scopes,
        lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
        revokedAt: k.revokedAt?.toISOString() ?? null,
        createdAt: k.createdAt.toISOString(),
      })),
    };
  },
});
