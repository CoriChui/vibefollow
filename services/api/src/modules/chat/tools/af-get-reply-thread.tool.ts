/**
 * af_get_reply_thread tool
 *
 * Returns one reply's full body + analysis + linked draft excerpt + any
 * AI-composed reply drafts that aren't superseded. Read-only.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afGetReplyThreadTool = defineTool({
  name: 'af_get_reply_thread',
  description:
    'Fetch one inbound reply by id with full body, tone+intent analysis, and the originating ' +
    "draft's subject (so the agent can answer 'what did X say in response to which message'). " +
    'Also returns any non-superseded reply-drafts the AI has composed.',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({
    replyId: z.string().uuid(),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const prisma = services.prisma;

    // Two-step lookup so the projectId ownership check is explicit. Prisma's
    // findFirst with both `where` filters + `include` was triggering TS
    // narrowing issues; splitting is cleaner.
    const baseReply = await prisma.reply.findUnique({
      where: { id: args.replyId },
      include: {
        draft: { select: { id: true, subject: true, triggerRule: true, sentAt: true } },
        replyDrafts: {
          where: { status: { not: 'superseded' } },
          orderBy: { generatedAt: 'desc' },
          take: 5,
          select: {
            id: true,
            bodyText: true,
            status: true,
            generatedAt: true,
            approvedAt: true,
          },
        },
      },
    });

    const reply = baseReply && baseReply.projectId === ctx.projectId ? baseReply : null;

    if (!reply) {
      return { error: 'reply_not_found', replyId: args.replyId };
    }

    return {
      replyId: reply.id,
      fromEmail: reply.fromEmail,
      subject: reply.subject ?? null,
      bodyText: reply.bodyText,
      tone: reply.tone,
      intent: reply.intent,
      toneReasoning: reply.toneReasoning,
      state: reply.state,
      receivedAt: reply.receivedAt.toISOString(),
      analysedAt: reply.analysedAt?.toISOString() ?? null,
      originatingDraft: reply.draft
        ? {
            draftId: reply.draft.id,
            subject: reply.draft.subject,
            triggerRule: reply.draft.triggerRule,
            sentAt: reply.draft.sentAt?.toISOString() ?? null,
          }
        : null,
      replyDrafts: reply.replyDrafts.map((rd) => ({
        replyDraftId: rd.id,
        bodyText: rd.bodyText,
        status: rd.status,
        generatedAt: rd.generatedAt.toISOString(),
        approvedAt: rd.approvedAt?.toISOString() ?? null,
      })),
    };
  },
});
