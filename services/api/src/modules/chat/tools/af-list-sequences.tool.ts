/**
 * af_list_sequences tool
 *
 * Returns all sequences for the active project with their attached trigger
 * rule, current status, step count, and live enrollment count. Read-only.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afListSequencesTool = defineTool({
  name: 'af_list_sequences',
  description:
    'List sequences (multi-touch series) for the active project. Returns sequenceId, name, ' +
    'status (active/paused/archived), step count, attached trigger rule kind, and a count of ' +
    'live enrollments. Use to answer "what sequences are running" or "is the welcome sequence ' +
    'still active".',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({}),
  handler: async (_args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const prisma = services.prisma;

    const sequences = await prisma.sequence.findMany({
      where: { projectId: ctx.projectId },
      orderBy: { createdAt: 'desc' },
      include: {
        triggerRuleConfig: { select: { kind: true, name: true } },
        _count: { select: { steps: true, enrollments: true } },
      },
    });

    return {
      total: sequences.length,
      sequences: sequences.map((s) => ({
        sequenceId: s.id,
        name: s.name,
        status: s.status,
        triggerRuleKind: s.triggerRuleConfig?.kind ?? null,
        triggerRuleName: s.triggerRuleConfig?.name ?? null,
        stepCount: s._count.steps,
        enrollmentCount: s._count.enrollments,
        createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
      })),
    };
  },
});
