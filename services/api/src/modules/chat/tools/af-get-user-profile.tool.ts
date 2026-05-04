/**
 * af_get_user_profile tool
 *
 * Retrieves a detailed user profile plus recent events for a specific tracked user.
 * Destructive: false | ConfirmationRequired: false | Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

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
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { userId, externalId } = args;

    if (!userId && !externalId) {
      return { ok: false as const, code: 'missing_identifier' as const };
    }

    // Find the user by either identifier, scoped to projectId
    let user: Awaited<ReturnType<typeof services.prisma.trackedUser.findFirst>>;

    if (userId) {
      user = await services.prisma.trackedUser.findFirst({
        where: { id: userId, projectId: ctx.projectId },
      });
    } else {
      user = await services.prisma.trackedUser.findFirst({
        where: { externalUserId: externalId!, projectId: ctx.projectId },
      });
    }

    if (!user) {
      return { ok: false as const, code: 'unknown_user' as const };
    }

    // Fetch recent events
    const recentEvents = await services.prisma.event.findMany({
      where: { trackedUserId: user.id, projectId: ctx.projectId },
      orderBy: { receivedAt: 'desc' },
      take: 10,
      select: { name: true, properties: true, receivedAt: true, occurredAt: true },
    });

    return {
      ok: true as const,
      user: {
        id: user.id,
        externalId: user.externalUserId,
        email: user.email,
        lifecycleStage: user.lifecycleStage,
        engagementScore: user.engagementScore,
        traits: user.traits,
        lastEventAt: user.lastEventAt?.toISOString() ?? null,
        planName: user.planName,
        planInterval: user.planInterval,
        planMrr: user.planMrr,
        createdAt: user.createdAt.toISOString(),
      },
      recentEvents: recentEvents.map((e) => ({
        name: e.name,
        properties: e.properties,
        receivedAt: e.receivedAt.toISOString(),
        occurredAt: e.occurredAt.toISOString(),
      })),
    };
  },
});
