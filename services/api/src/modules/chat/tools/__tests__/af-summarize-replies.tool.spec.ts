/**
 * Unit tests for af_summarize_replies tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { afSummarizeRepliesTool } from '../af-summarize-replies.tool.js';
import type { ChatToolServices } from '../../chat.types.js';

// ── Helpers ──────────────────────────────────────────────────────────────────

type ReplyRow = {
  id: string;
  subject: string | null;
  intent: string | null;
  extractedData: Record<string, string[]> | null;
};

function makeCtx(prismaOverrides: Partial<Record<string, unknown>> = {}): ToolHandlerCtx {
  return {
    projectId: 'proj-1',
    founderId: 'founder-1',
    executorKind: 'in-process',
    idempotencyKey: undefined,
    services: {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: {
        reply: {
          findMany: jest.fn(),
        },
        ...prismaOverrides,
      } as unknown as ChatToolServices['prisma'],
    },
  };
}

function getFindManyMock(ctx: ToolHandlerCtx): jest.Mock {
  const services = ctx.services as ChatToolServices;
  // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any
  return (services.prisma as any).reply.findMany as jest.Mock;
}

const SINCE = '2024-01-01T00:00:00.000Z';

// ── Metadata ─────────────────────────────────────────────────────────────────

describe('af_summarize_replies metadata', () => {
  it('has correct name and flags', () => {
    expect(afSummarizeRepliesTool.name).toBe('af_summarize_replies');
    expect(afSummarizeRepliesTool.destructive).toBe(false);
    expect(afSummarizeRepliesTool.confirmationRequired).toBe(false);
    expect(afSummarizeRepliesTool.scopes).toContain('replies:read');
  });
});

// ── Happy path ────────────────────────────────────────────────────────────────

describe('af_summarize_replies handler', () => {
  it('returns totalReplies, byIntent sorted desc, and topThemes', async () => {
    const rows: ReplyRow[] = [
      { id: '1', subject: 'Interested in Pro', intent: 'interested', extractedData: null },
      { id: '2', subject: 'Re: Pricing question', intent: 'question', extractedData: null },
      { id: '3', subject: 'Cancel pls', intent: 'unsubscribe_intent', extractedData: null },
      {
        id: '4',
        subject: 'Another interest',
        intent: 'interested',
        extractedData: { requestedFeatures: ['SSO'] },
      },
      {
        id: '5',
        subject: 'Feature request',
        intent: 'interested',
        extractedData: { requestedFeatures: ['SSO', 'API access'] },
      },
    ];

    const ctx = makeCtx();
    const findManyMock = getFindManyMock(ctx);
    findManyMock.mockResolvedValue(rows);

    const result = (await afSummarizeRepliesTool.handler({ sinceIso: SINCE }, ctx)) as {
      totalReplies: number;
      byIntent: { intent: string; count: number }[];
      topThemes: { theme: string; count: number; examples: string[] }[];
    };

    expect(result.totalReplies).toBe(5);

    // byIntent sorted descending by count
    expect(result.byIntent[0].intent).toBe('interested');
    expect(result.byIntent[0].count).toBe(3);
    expect(result.byIntent[1].intent).toBe('question');
    expect(result.byIntent[1].count).toBe(1);

    // topThemes — SSO appears in 2 rows under requestedFeatures
    const ssoTheme = result.topThemes.find((t) => t.theme.includes('sso'));
    expect(ssoTheme).toBeDefined();
    expect(ssoTheme!.count).toBe(2);
  });

  it('passes sinceIso as gte filter and projectId', async () => {
    const ctx = makeCtx();
    const findManyMock = getFindManyMock(ctx);
    findManyMock.mockResolvedValue([]);

    await afSummarizeRepliesTool.handler({ sinceIso: SINCE }, ctx);

    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const callArgs = findManyMock.mock.calls[0][0] as {
      where: { projectId: string; receivedAt: { gte: Date } };
    };
    expect(callArgs.where.projectId).toBe('proj-1');
    expect(callArgs.where.receivedAt.gte).toEqual(new Date(SINCE));
  });

  it('respects intentFilter when provided', async () => {
    const ctx = makeCtx();
    const findManyMock = getFindManyMock(ctx);
    findManyMock.mockResolvedValue([]);

    await afSummarizeRepliesTool.handler({ sinceIso: SINCE, intentFilter: 'interested' }, ctx);

    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const callArgs = findManyMock.mock.calls[0][0] as { where: { intent?: string } };
    expect(callArgs.where.intent).toBe('interested');
  });

  it('respects toneFilter when provided', async () => {
    const ctx = makeCtx();
    const findManyMock = getFindManyMock(ctx);
    findManyMock.mockResolvedValue([]);

    await afSummarizeRepliesTool.handler({ sinceIso: SINCE, toneFilter: 'positive' }, ctx);

    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const callArgs = findManyMock.mock.calls[0][0] as { where: { tone?: string } };
    expect(callArgs.where.tone).toBe('positive');
  });

  it('applies custom limit', async () => {
    const ctx = makeCtx();
    const findManyMock = getFindManyMock(ctx);
    findManyMock.mockResolvedValue([]);

    await afSummarizeRepliesTool.handler({ sinceIso: SINCE, limit: 50 }, ctx);

    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const callArgs = findManyMock.mock.calls[0][0] as { take: number };
    expect(callArgs.take).toBe(50);
  });

  it('returns empty results for zero replies', async () => {
    const ctx = makeCtx();
    const findManyMock = getFindManyMock(ctx);
    findManyMock.mockResolvedValue([]);

    const result = (await afSummarizeRepliesTool.handler({ sinceIso: SINCE }, ctx)) as {
      totalReplies: number;
      byIntent: unknown[];
      topThemes: unknown[];
    };

    expect(result.totalReplies).toBe(0);
    expect(result.byIntent).toHaveLength(0);
    expect(result.topThemes).toHaveLength(0);
  });

  it('caps byIntent at 8 buckets even with more intents', async () => {
    const intents = [
      'interested',
      'question',
      'objection',
      'meeting_request',
      'support_issue',
      'out_of_office',
      'other',
      'unsubscribe_intent',
    ];
    const rows: ReplyRow[] = intents.flatMap((intent, idx) =>
      Array.from({ length: idx + 1 }, (_, i) => ({
        id: `${intent}-${i}`,
        subject: `Subject ${i}`,
        intent,
        extractedData: null,
      })),
    );

    const ctx = makeCtx();
    const findManyMock = getFindManyMock(ctx);
    findManyMock.mockResolvedValue(rows);

    const result = (await afSummarizeRepliesTool.handler({ sinceIso: SINCE }, ctx)) as {
      byIntent: { intent: string; count: number }[];
    };

    expect(result.byIntent.length).toBeLessThanOrEqual(8);
  });

  it('caps topThemes at 3 themes', async () => {
    const rows: ReplyRow[] = [
      {
        id: '1',
        subject: null,
        intent: 'interested',
        extractedData: {
          requestedFeatures: ['SSO', 'API access', 'Webhooks'],
          blockers: ['Pricing', 'Contract length'],
          competitorMentions: ['Competitor A'],
        },
      },
    ];

    const ctx = makeCtx();
    const findManyMock = getFindManyMock(ctx);
    findManyMock.mockResolvedValue(rows);

    const result = (await afSummarizeRepliesTool.handler({ sinceIso: SINCE }, ctx)) as {
      topThemes: unknown[];
    };

    expect(result.topThemes.length).toBeLessThanOrEqual(3);
  });

  it('skips replies with null intent when grouping by intent', async () => {
    const rows: ReplyRow[] = [
      { id: '1', subject: 'No intent yet', intent: null, extractedData: null },
      { id: '2', subject: 'Has intent', intent: 'interested', extractedData: null },
    ];

    const ctx = makeCtx();
    const findManyMock = getFindManyMock(ctx);
    findManyMock.mockResolvedValue(rows);

    const result = (await afSummarizeRepliesTool.handler({ sinceIso: SINCE }, ctx)) as {
      totalReplies: number;
      byIntent: { intent: string; count: number }[];
    };

    expect(result.totalReplies).toBe(2);
    expect(result.byIntent).toHaveLength(1);
    expect(result.byIntent[0].intent).toBe('interested');
  });
});
