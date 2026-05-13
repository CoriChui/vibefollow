/**
 * af_list_key_actions tool
 *
 * Returns the project's KeyAction catalogue — event names, conversion flag,
 * engagement weight, plus the last-seen timestamp of each in the events
 * stream (so the agent can answer "is the signup event actually firing").
 * Read-only.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afListKeyActionsTool = defineTool({
  name: 'af_list_key_actions',
  description:
    "List the project's key-action catalogue (events the AI tracks). Returns name, " +
    'isConversion flag, engagementWeight, lifecycle stage hint, plus lastFiredAt (most ' +
    'recent event with that name) so you can spot which events are wired vs dormant.',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({}),
  handler: async (_args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const prisma = services.prisma;

    const actions = await prisma.keyAction.findMany({
      where: { projectId: ctx.projectId },
      orderBy: [{ isConversion: 'desc' }, { position: 'asc' }, { name: 'asc' }],
    });

    if (actions.length === 0) {
      return { total: 0, actions: [] };
    }

    // Last-seen timestamp per backing event name. A key-action maps to
    // potentially multiple raw event names (its eventNames[] array), so we
    // group across the union and resolve per-action max in the map below.
    const allEventNames = Array.from(new Set(actions.flatMap((a) => a.eventNames)));
    const lastSeen = allEventNames.length
      ? await prisma.event.groupBy({
          by: ['name'],
          where: { projectId: ctx.projectId, name: { in: allEventNames } },
          _max: { occurredAt: true },
        })
      : [];
    const lastSeenByName = new Map<string, Date | null>();
    for (const g of lastSeen) lastSeenByName.set(g.name, g._max.occurredAt);

    return {
      total: actions.length,
      actions: actions.map((a) => {
        const lastFiredAt = a.eventNames
          .map((n) => lastSeenByName.get(n))
          .filter((d): d is Date => d instanceof Date)
          .sort((x, y) => y.getTime() - x.getTime())[0];
        return {
          keyActionId: a.id,
          name: a.name,
          eventNames: a.eventNames,
          isConversion: a.isConversion,
          weight: a.weight,
          requiredCount: a.requiredCount,
          position: a.position,
          lastFiredAt: lastFiredAt?.toISOString() ?? null,
          updatedAt: a.updatedAt.toISOString(),
        };
      }),
    };
  },
});
