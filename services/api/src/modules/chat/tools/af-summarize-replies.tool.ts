/**
 * af_summarize_replies tool
 *
 * Summarize recent inbound replies grouped by intent. Returns top intent buckets
 * and themes from extractedData. Read-only — no DB write.
 * Destructive: false | ConfirmationRequired: false | Scopes: ['replies:read']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import { ReplyIntentSchema } from '@ai-revenue-manager/shared';
import type { ChatToolServices } from '../chat.types.js';

export const afSummarizeRepliesTool = defineTool({
  name: 'af_summarize_replies',
  description:
    'Summarize recent inbound replies grouped by intent. ' +
    'Returns top intent buckets and themes from extractedData. ' +
    'Read-only — no DB write.',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['replies:read'] as const,
  inputSchema: z.object({
    sinceIso: z
      .string()
      .datetime()
      .describe('ISO 8601 datetime — only replies received at or after this timestamp'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(200)
      .optional()
      .describe('Max replies to analyse (default 200)'),
    intentFilter: ReplyIntentSchema.optional().describe('Narrow to a single intent value'),
    toneFilter: z
      .enum(['positive', 'neutral', 'negative'])
      .optional()
      .describe('Narrow to a single tone value'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { prisma } = services;

    const where = {
      projectId: ctx.projectId,
      receivedAt: { gte: new Date(args.sinceIso) },
      ...(args.intentFilter !== undefined && { intent: args.intentFilter }),
      ...(args.toneFilter !== undefined && { tone: args.toneFilter }),
    };

    const replies = await prisma.reply.findMany({
      where,
      take: args.limit ?? 200,
      orderBy: { receivedAt: 'desc' },
      select: { id: true, subject: true, intent: true, extractedData: true },
    });

    // Group by intent
    const byIntentMap = new Map<string, { count: number; sampleSubjects: string[] }>();
    for (const r of replies) {
      if (!r.intent) continue;
      const bucket = byIntentMap.get(r.intent) ?? { count: 0, sampleSubjects: [] };
      bucket.count++;
      if (bucket.sampleSubjects.length < 3 && r.subject) bucket.sampleSubjects.push(r.subject);
      byIntentMap.set(r.intent, bucket);
    }
    const byIntent = [...byIntentMap.entries()]
      .map(([intent, v]) => ({ intent, ...v }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    // Aggregate top themes from extractedData
    const themeCounts = new Map<string, { count: number; examples: Set<string> }>();
    for (const r of replies) {
      const ed = r.extractedData as Record<string, string[]> | null;
      if (!ed) continue;
      for (const key of ['requestedFeatures', 'blockers', 'competitorMentions'] as const) {
        const arr = ed[key];
        if (!Array.isArray(arr)) continue;
        for (const item of arr) {
          const norm = String(item).trim().toLowerCase();
          if (!norm) continue;
          const themeKey = `${key}::${norm}`;
          const e = themeCounts.get(themeKey) ?? { count: 0, examples: new Set<string>() };
          e.count++;
          if (e.examples.size < 3) e.examples.add(String(item).trim());
          themeCounts.set(themeKey, e);
        }
      }
    }
    const topThemes = [...themeCounts.entries()]
      .map(([theme, v]) => ({ theme, count: v.count, examples: [...v.examples] }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);

    return {
      totalReplies: replies.length,
      byIntent,
      topThemes,
    };
  },
});
