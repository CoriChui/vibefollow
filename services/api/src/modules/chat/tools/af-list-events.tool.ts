/**
 * af_list_events tool
 *
 * Returns the last N raw events ingested for the project, optionally filtered
 * by event name. Useful for answering "did the signup event fire today" /
 * "show me the last 10 events" / "is my integration working". Read-only.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { Prisma } from '@prisma/client';
import type { ChatToolServices } from '../chat.types.js';

export const afListEventsTool = defineTool({
  name: 'af_list_events',
  description:
    'List the most recent raw events ingested for the project. Returns up to `limit` (default ' +
    '20, max 100) ordered by occurredAt DESC, with optional `name` exact-match filter. Use ' +
    'for "did event X fire" / "is my integration alive" / "show me the latest events".',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({
    name: z.string().max(80).optional(),
    sinceHours: z.number().int().min(1).max(720).optional(),
    limit: z.number().int().min(1).max(100).optional().default(20),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const prisma = services.prisma;

    const where: Prisma.EventWhereInput = { projectId: ctx.projectId };
    if (args.name) where.name = args.name;
    if (typeof args.sinceHours === 'number') {
      where.occurredAt = { gte: new Date(Date.now() - args.sinceHours * 60 * 60 * 1000) };
    }

    const [total, events] = await Promise.all([
      prisma.event.count({ where }),
      prisma.event.findMany({
        where,
        orderBy: { occurredAt: 'desc' },
        take: args.limit ?? 20,
        select: {
          id: true,
          name: true,
          trackedUserId: true,
          properties: true,
          occurredAt: true,
          receivedAt: true,
        },
      }),
    ]);

    return {
      total,
      events: events.map((e) => ({
        eventId: e.id,
        name: e.name,
        trackedUserId: e.trackedUserId,
        properties: e.properties,
        occurredAt: e.occurredAt.toISOString(),
        receivedAt: e.receivedAt.toISOString(),
      })),
    };
  },
});
