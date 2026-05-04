/**
 * af_compose_reply_draft tool
 *
 * Generate a fresh ReplyDraft for an inbound reply. Supersedes any existing
 * pending drafts for that reply. Delegates to ReplyDraftService.regenerate(),
 * which internally wraps the mutation in AgentActionWriter.execute().
 * Destructive: true | ConfirmationRequired: true | Scopes: ['replies:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afComposeReplyDraftTool = defineTool({
  name: 'af_compose_reply_draft',
  description:
    'Generate a fresh ReplyDraft for an inbound reply. ' +
    'Supersedes any existing pending drafts for that reply. ' +
    'Requires a confirmation token.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['replies:write'] as const,
  inputSchema: z.object({
    replyId: z.string().uuid().describe('UUID of the inbound Reply to compose a draft for'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { replyDraftService } = services;

    if (!replyDraftService) {
      throw new Error('replyDraftService not wired');
    }

    // regenerate() internally calls AgentActionWriter.execute, so we do not double-wrap.
    const result = await replyDraftService.regenerate({
      founderId: ctx.founderId,
      projectId: ctx.projectId,
      replyId: args.replyId,
    });

    return {
      replyDraftId: result.replyDraftId,
      intent: result.intent,
      bodyTextPreview: result.bodyText.slice(0, 200),
    };
  },
});
