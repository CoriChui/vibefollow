/**
 * af_list_replies tool
 *
 * Lists inbound replies for the active project with optional tone / intent /
 * search filters. Returns aggregate counts plus a small sample. Read-only.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { Prisma } from '@prisma/client';
import type { ChatToolServices } from '../chat.types.js';

const ToneEnum = z.enum(['positive', 'neutral', 'negative']);
const IntentEnum = z.enum([
  'interested',
  'objection',
  'question',
  'meeting_request',
  'unsubscribe_intent',
  'support_issue',
  'out_of_office',
  'other',
]);

export const afListRepliesTool = defineTool({
  name: 'af_list_replies',
  description:
    'List inbound replies for the active project with optional tone / intent / search filters. ' +
    'Returns total + byTone + byIntent counts and up to `limit` sample rows (default 10) ordered ' +
    'by receivedAt DESC. Tones: positive/neutral/negative. Intents: interested, objection, ' +
    'question, meeting_request, unsubscribe_intent, support_issue, out_of_office, other. ' +
    'Search matches fromEmail / subject / bodyText (case-insensitive).',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({
    tone: ToneEnum.optional(),
    intent: IntentEnum.optional(),
    search: z.string().max(200).optional(),
    limit: z.number().int().min(1).max(50).optional().default(10),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const prisma = services.prisma;

    const where: Prisma.ReplyWhereInput = { projectId: ctx.projectId };
    if (args.tone) where.tone = args.tone;
    if (args.intent) where.intent = args.intent;
    if (args.search && args.search.trim().length > 0) {
      const q = args.search.trim();
      where.OR = [
        { fromEmail: { contains: q, mode: 'insensitive' } },
        { subject: { contains: q, mode: 'insensitive' } },
        { bodyText: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [total, byTone, byIntent, samples] = await Promise.all([
      prisma.reply.count({ where }),
      prisma.reply.groupBy({ by: ['tone'], where, _count: true }),
      prisma.reply.groupBy({ by: ['intent'], where, _count: true }),
      prisma.reply.findMany({
        where,
        orderBy: { receivedAt: 'desc' },
        take: args.limit ?? 10,
        select: {
          id: true,
          fromEmail: true,
          subject: true,
          tone: true,
          intent: true,
          toneReasoning: true,
          receivedAt: true,
          draftId: true,
        },
      }),
    ]);

    const toneCounts: Record<string, number> = {};
    for (const g of byTone) toneCounts[g.tone ?? 'unknown'] = g._count;
    const intentCounts: Record<string, number> = {};
    for (const g of byIntent) intentCounts[g.intent ?? 'unknown'] = g._count;

    return {
      total,
      byTone: toneCounts,
      byIntent: intentCounts,
      samples: samples.map((r) => ({
        replyId: r.id,
        fromEmail: r.fromEmail,
        subject: r.subject ?? null,
        tone: r.tone,
        intent: r.intent,
        toneReasoning: r.toneReasoning,
        receivedAt: r.receivedAt.toISOString(),
        draftId: r.draftId,
      })),
    };
  },
});
