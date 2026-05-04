/**
 * Unit tests for af_compose_reply_draft tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { afComposeReplyDraftTool } from '../af-compose-reply-draft.tool.js';
import type { ChatToolServices } from '../../chat.types.js';
import type { ReplyDraftService } from '../../../reply-handling/reply-draft.service.js';

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeCtx(services: Partial<ChatToolServices> = {}): ToolHandlerCtx {
  return {
    projectId: 'proj-1',
    founderId: 'founder-1',
    executorKind: 'in-process',
    idempotencyKey: 'idem-1',
    services: {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: {} as ChatToolServices['prisma'],
      ...services,
    },
  };
}

const REPLY_ID = '00000000-0000-4000-8000-000000000001';
const DRAFT_ID = '00000000-0000-4000-8000-000000000002';

// ── Metadata ─────────────────────────────────────────────────────────────────

describe('af_compose_reply_draft metadata', () => {
  it('has correct name and flags', () => {
    expect(afComposeReplyDraftTool.name).toBe('af_compose_reply_draft');
    expect(afComposeReplyDraftTool.destructive).toBe(true);
    expect(afComposeReplyDraftTool.confirmationRequired).toBe(true);
    expect(afComposeReplyDraftTool.idempotencyRequired).toBe(true);
    expect(afComposeReplyDraftTool.scopes).toContain('replies:write');
  });
});

// ── Happy path ────────────────────────────────────────────────────────────────

describe('af_compose_reply_draft handler', () => {
  it('calls replyDraftService.regenerate with correct args and returns shaped result', async () => {
    const regenerateMock = jest.fn().mockResolvedValue({
      replyDraftId: DRAFT_ID,
      bodyText: 'Hello! Thanks for your interest. We would love to schedule a call.',
      intent: 'interested',
    });

    const ctx = makeCtx({
      replyDraftService: {
        regenerate: regenerateMock,
      } as unknown as ReplyDraftService,
    });

    const result = (await afComposeReplyDraftTool.handler({ replyId: REPLY_ID }, ctx)) as {
      replyDraftId: string;
      intent: string;
      bodyTextPreview: string;
    };

    expect(regenerateMock).toHaveBeenCalledWith({
      founderId: 'founder-1',
      projectId: 'proj-1',
      replyId: REPLY_ID,
    });

    expect(result.replyDraftId).toBe(DRAFT_ID);
    expect(result.intent).toBe('interested');
    expect(result.bodyTextPreview).toBe(
      'Hello! Thanks for your interest. We would love to schedule a call.',
    );
  });

  it('truncates bodyTextPreview to 200 characters', async () => {
    const longBody = 'A'.repeat(300);
    const regenerateMock = jest.fn().mockResolvedValue({
      replyDraftId: DRAFT_ID,
      bodyText: longBody,
      intent: 'question',
    });

    const ctx = makeCtx({
      replyDraftService: {
        regenerate: regenerateMock,
      } as unknown as ReplyDraftService,
    });

    const result = (await afComposeReplyDraftTool.handler({ replyId: REPLY_ID }, ctx)) as {
      bodyTextPreview: string;
    };

    expect(result.bodyTextPreview).toHaveLength(200);
    expect(result.bodyTextPreview).toBe('A'.repeat(200));
  });

  it('throws if replyDraftService is not wired', async () => {
    const ctx = makeCtx(); // no replyDraftService

    await expect(afComposeReplyDraftTool.handler({ replyId: REPLY_ID }, ctx)).rejects.toThrow(
      'replyDraftService not wired',
    );
  });

  it('propagates errors from regenerate upward', async () => {
    const regenerateMock = jest.fn().mockRejectedValue(new Error('analyser failed'));

    const ctx = makeCtx({
      replyDraftService: {
        regenerate: regenerateMock,
      } as unknown as ReplyDraftService,
    });

    await expect(afComposeReplyDraftTool.handler({ replyId: REPLY_ID }, ctx)).rejects.toThrow(
      'analyser failed',
    );
  });

  it('passes projectId and founderId from ctx (not from args)', async () => {
    const regenerateMock = jest.fn().mockResolvedValue({
      replyDraftId: DRAFT_ID,
      bodyText: 'Body',
      intent: 'meeting_request',
    });

    const ctx = makeCtx({
      replyDraftService: {
        regenerate: regenerateMock,
      } as unknown as ReplyDraftService,
    });
    // Override to verify ctx values are used
    ctx.projectId = 'proj-from-ctx';
    ctx.founderId = 'founder-from-ctx';

    await afComposeReplyDraftTool.handler({ replyId: REPLY_ID }, ctx);

    expect(regenerateMock).toHaveBeenCalledWith({
      founderId: 'founder-from-ctx',
      projectId: 'proj-from-ctx',
      replyId: REPLY_ID,
    });
  });
});
