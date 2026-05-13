/**
 * af_list_agent_actions tool
 *
 * Returns the AI-action audit log — every AgentAction the chat agent or
 * the in-app system has written, with tool name, surface, actor, input
 * payload, result. Read-only.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { Prisma } from '@prisma/client';
import type { ChatToolServices } from '../chat.types.js';

export const afListAgentActionsTool = defineTool({
  name: 'af_list_agent_actions',
  description:
    'List recent AgentAction audit-log entries for the project. Each entry records a tool ' +
    'invocation the AI made (toolName, surface=in_app_chat/...|mcp_loopback, actor, ' +
    'inputs, result). Use for "what did the AI do yesterday" / "show me the last actions".',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({
    toolName: z.string().max(80).optional(),
    sinceHours: z.number().int().min(1).max(720).optional(),
    limit: z.number().int().min(1).max(50).optional().default(20),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const prisma = services.prisma;

    const where: Prisma.AgentActionWhereInput = { projectId: ctx.projectId };
    if (args.toolName) where.toolName = args.toolName;
    if (typeof args.sinceHours === 'number') {
      where.createdAt = { gte: new Date(Date.now() - args.sinceHours * 60 * 60 * 1000) };
    }

    const [total, actions] = await Promise.all([
      prisma.agentAction.count({ where }),
      prisma.agentAction.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: args.limit ?? 20,
      }),
    ]);

    return {
      total,
      actions: actions.map((a) => ({
        agentActionId: a.id,
        toolName: a.toolName,
        surface: a.surface,
        status: a.status,
        requiresApproval: a.requiresApproval,
        args: a.argsJson,
        beforeState: a.beforeState,
        afterState: a.afterState,
        errorMessage: a.errorMessage,
        costMicroUsd: a.costMicroUsd === null ? null : Number(a.costMicroUsd),
        createdAt: a.createdAt.toISOString(),
      })),
    };
  },
});
