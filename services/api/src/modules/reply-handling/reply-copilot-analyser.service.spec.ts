/**
 * ReplyCopilotAnalyserService unit tests.
 *
 * All external dependencies (PrismaService, ToneAnthropicProvider, ConfigService)
 * are mocked — no real API calls or DB queries.
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ReplyCopilotAnalyserService } from './reply-copilot-analyser.service.js';
import { ToneAnthropicProvider } from './tone-anthropic.provider.js';
import { PrismaService } from '../../database/prisma.service.js';

// ── Constants ─────────────────────────────────────────────────────────────────

const REPLY_ID = '00000000-0000-4000-8000-000000000020';
const PROJECT_ID = '00000000-0000-4000-8000-000000000021';
const TRACKED_USER_ID = '00000000-0000-4000-8000-000000000022';
const REPLY_DRAFT_ID = '00000000-0000-4000-8000-000000000023';
const FROM_EMAIL = 'user@example.com';

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeToolUseResponse(input: Record<string, unknown>) {
  return {
    content: [
      {
        type: 'tool_use' as const,
        id: 'tool-use-1',
        name: 'classify_extract_draft',
        input,
      },
    ],
  };
}

function makeCopilotOutput(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    tone: 'positive',
    intent: 'interested',
    reasoning: 'User expressed enthusiasm',
    extractedData: undefined,
    draftBody: 'Thanks for your interest! Let me know when you would like to connect.',
    ...overrides,
  };
}

function makeReplyRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: REPLY_ID,
    projectId: PROJECT_ID,
    trackedUserId: TRACKED_USER_ID,
    fromEmail: FROM_EMAIL,
    bodyText: 'I would love to learn more about your product!',
    intent: null,
    ...overrides,
  };
}

// ── Test suite ────────────────────────────────────────────────────────────────

describe('ReplyCopilotAnalyserService', () => {
  let service: ReplyCopilotAnalyserService;
  let mockPrisma: {
    reply: {
      findUnique: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      update: jest.Mock;
    };
    trackedUser: {
      findUniqueOrThrow: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    suppression: {
      upsert: jest.Mock;
    };
    replyDraft: {
      create: jest.Mock;
    };
    $transaction: jest.Mock;
  };
  let mockAnthropicClient: { messages: { create: jest.Mock } };
  let mockToneAnthropicProvider: { getClient: jest.Mock };

  beforeEach(async () => {
    mockAnthropicClient = {
      messages: { create: jest.fn() },
    };

    mockToneAnthropicProvider = {
      getClient: jest.fn().mockReturnValue(mockAnthropicClient),
    };

    mockPrisma = {
      reply: {
        findUnique: jest.fn().mockResolvedValue(makeReplyRow()),
        findUniqueOrThrow: jest.fn().mockResolvedValue(makeReplyRow()),
        update: jest.fn().mockResolvedValue({}),
      },
      trackedUser: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ traits: {} }),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      suppression: {
        upsert: jest.fn().mockResolvedValue({}),
      },
      replyDraft: {
        create: jest.fn().mockResolvedValue({ id: REPLY_DRAFT_ID, bodyText: 'Draft reply here.' }),
      },
      $transaction: jest
        .fn()
        .mockImplementation(async (cb: (tx: typeof mockPrisma) => Promise<unknown>) => {
          return cb(mockPrisma);
        }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReplyCopilotAnalyserService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ToneAnthropicProvider, useValue: mockToneAnthropicProvider },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().mockReturnValue('claude-haiku-4-5-test'),
          },
        },
      ],
    }).compile();

    service = module.get<ReplyCopilotAnalyserService>(ReplyCopilotAnalyserService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // ── intent=interested ────────────────────────────────────────────────────────

  it('intent=interested: updates Reply + creates ReplyDraft with bodyText=draftBody', async () => {
    mockAnthropicClient.messages.create.mockResolvedValue(
      makeToolUseResponse(
        makeCopilotOutput({
          tone: 'positive',
          intent: 'interested',
          draftBody: 'Great, let me tell you more!',
        }),
      ),
    );

    await service.analyse(REPLY_ID);

    // Reply updated
    expect(mockPrisma.reply.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: REPLY_ID },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          tone: 'positive',
          intent: 'interested',
          state: 'analysed',
        }),
      }),
    );

    // ReplyDraft created
    expect(mockPrisma.replyDraft.create).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          replyId: REPLY_ID,
          projectId: PROJECT_ID,
          bodyText: 'Great, let me tell you more!',
          status: 'pending',
        }),
      }),
    );

    // No Suppression
    expect(mockPrisma.suppression.upsert).not.toHaveBeenCalled();
  });

  // ── intent=unsubscribe_intent + detector match ───────────────────────────────

  it('intent=unsubscribe_intent + detector match: upserts Suppression unsubscribe + cascades lifecycleStage, NO ReplyDraft', async () => {
    mockPrisma.reply.findUnique.mockResolvedValue(
      makeReplyRow({ bodyText: 'Please remove me from your mailing list.' }),
    );
    mockAnthropicClient.messages.create.mockResolvedValue(
      makeToolUseResponse(
        makeCopilotOutput({ tone: 'negative', intent: 'unsubscribe_intent', draftBody: null }),
      ),
    );

    await service.analyse(REPLY_ID);

    // Suppression upserted with status='unsubscribe' so the lifecycle-cascade
    // logic (mirrored from SuppressionService.suppress) fires uniformly with
    // one-click unsubscribes (REQ-100).
    expect(mockPrisma.suppression.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          projectId_emailLower: {
            projectId: PROJECT_ID,
            emailLower: FROM_EMAIL.toLowerCase(),
          },
        },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        create: expect.objectContaining({
          status: 'unsubscribe',
          source: 'reply_inbound',
          reason: REPLY_ID,
        }),
      }),
    );

    // Lifecycle cascade: TrackedUser flipped to 'unsubscribed' so audience
    // filters and outbound dashboards treat it as terminal.
    expect(mockPrisma.trackedUser.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          projectId: PROJECT_ID,
          email: { equals: FROM_EMAIL, mode: 'insensitive' },
          lifecycleStage: { not: 'unsubscribed' },
        }),
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ lifecycleStage: 'unsubscribed' }),
      }),
    );

    // NO ReplyDraft
    expect(mockPrisma.replyDraft.create).not.toHaveBeenCalled();
  });

  // ── intent=unsubscribe_intent + detector miss ────────────────────────────────

  it('intent=unsubscribe_intent + detector miss: Suppression NOT written; intent still persisted', async () => {
    // A body that the LLM classifies as unsubscribe_intent but the detector doesn't match
    mockPrisma.reply.findUnique.mockResolvedValue(
      makeReplyRow({
        bodyText: "I'll unsubscribe later if it doesn't help.",
      }),
    );
    mockAnthropicClient.messages.create.mockResolvedValue(
      makeToolUseResponse(
        makeCopilotOutput({ tone: 'neutral', intent: 'unsubscribe_intent', draftBody: null }),
      ),
    );

    await service.analyse(REPLY_ID);

    // Suppression NOT written
    expect(mockPrisma.suppression.upsert).not.toHaveBeenCalled();

    // Reply still updated with intent
    expect(mockPrisma.reply.update).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ intent: 'unsubscribe_intent', state: 'analysed' }),
      }),
    );

    // No ReplyDraft
    expect(mockPrisma.replyDraft.create).not.toHaveBeenCalled();
  });

  // ── intent=out_of_office ─────────────────────────────────────────────────────

  it('intent=out_of_office: no ReplyDraft, no Suppression', async () => {
    mockAnthropicClient.messages.create.mockResolvedValue(
      makeToolUseResponse(
        makeCopilotOutput({ tone: 'neutral', intent: 'out_of_office', draftBody: null }),
      ),
    );

    await service.analyse(REPLY_ID);

    expect(mockPrisma.replyDraft.create).not.toHaveBeenCalled();
    expect(mockPrisma.suppression.upsert).not.toHaveBeenCalled();
    expect(mockPrisma.reply.update).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ intent: 'out_of_office', state: 'analysed' }),
      }),
    );
  });

  // ── intent=meeting_request ───────────────────────────────────────────────────

  it('intent=meeting_request: extractedData.meetingProposals populated; ReplyDraft created', async () => {
    mockAnthropicClient.messages.create.mockResolvedValue(
      makeToolUseResponse(
        makeCopilotOutput({
          tone: 'positive',
          intent: 'meeting_request',
          extractedData: { meetingProposals: ['Tuesday 3pm', 'Thursday 10am'] },
          draftBody: 'Happy to connect! Does Tuesday 3pm work for you?',
        }),
      ),
    );

    await service.analyse(REPLY_ID);

    // extractedData persisted on Reply
    expect(mockPrisma.reply.update).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          intent: 'meeting_request',
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          extractedData: expect.objectContaining({
            meetingProposals: ['Tuesday 3pm', 'Thursday 10am'],
          }),
        }),
      }),
    );

    // ReplyDraft created
    expect(mockPrisma.replyDraft.create).toHaveBeenCalled();
  });

  // ── Negative tone: TrackedUser side effects ──────────────────────────────────

  it('tone=negative: updates TrackedUser (negativelyRepliedAt, engagementScore -25, unsubscribe_candidate)', async () => {
    mockPrisma.trackedUser.findUniqueOrThrow.mockResolvedValue({
      traits: { existing_flag: true },
    });
    mockAnthropicClient.messages.create.mockResolvedValue(
      makeToolUseResponse(
        makeCopilotOutput({
          tone: 'negative',
          intent: 'objection',
          draftBody: "I understand your concern. Let's discuss how we can address it.",
        }),
      ),
    );

    await service.analyse(REPLY_ID);

    expect(mockPrisma.trackedUser.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: TRACKED_USER_ID },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          engagementScore: { decrement: 25 },
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          traits: expect.objectContaining({
            existing_flag: true,
            unsubscribe_candidate: true,
          }),
        }),
      }),
    );
  });

  // ── ZodError on Anthropic response ──────────────────────────────────────────

  it('ZodError on Anthropic response: marks Reply.state=failed; no partial side effects', async () => {
    mockAnthropicClient.messages.create.mockResolvedValue(
      makeToolUseResponse({ tone: 'INVALID_TONE', intent: 'interested' }), // fails Zod
    );

    await service.analyse(REPLY_ID);

    // Only markFailed update called (data: { state: 'failed' })
    const updateCalls = mockPrisma.reply.update.mock.calls as Array<
      [{ data: { state: string; tone?: string } }]
    >;
    expect(updateCalls.length).toBeGreaterThanOrEqual(1);
    const failedCall = updateCalls.find(([args]) => args.data.state === 'failed');
    expect(failedCall).toBeDefined();

    // No side effects
    expect(mockPrisma.trackedUser.update).not.toHaveBeenCalled();
    expect(mockPrisma.suppression.upsert).not.toHaveBeenCalled();
    expect(mockPrisma.replyDraft.create).not.toHaveBeenCalled();
  });

  // ── No tool_use block ────────────────────────────────────────────────────────

  it('no tool_use block: marks Reply.state=failed', async () => {
    mockAnthropicClient.messages.create.mockResolvedValue({
      content: [{ type: 'text', text: 'I cannot help with this.' }],
    });

    await service.analyse(REPLY_ID);

    expect(mockPrisma.reply.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { state: 'failed' } }),
    );
  });

  // ── Anthropic API throws ─────────────────────────────────────────────────────

  it('Anthropic API throws: marks Reply.state=failed; does not propagate error', async () => {
    mockAnthropicClient.messages.create.mockRejectedValue(new Error('rate limit'));

    await expect(service.analyse(REPLY_ID)).resolves.toBeUndefined();

    expect(mockPrisma.reply.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { state: 'failed' } }),
    );
  });

  // ── Reply not found ──────────────────────────────────────────────────────────

  it('Reply not found: returns without calling Anthropic', async () => {
    mockPrisma.reply.findUnique.mockResolvedValue(null);

    await service.analyse(REPLY_ID);

    expect(mockAnthropicClient.messages.create).not.toHaveBeenCalled();
    expect(mockPrisma.reply.update).not.toHaveBeenCalled();
  });

  // ── draftOnly ────────────────────────────────────────────────────────────────

  describe('draftOnly', () => {
    it('returns new ReplyDraft for a draft-eligible intent', async () => {
      mockPrisma.reply.findUniqueOrThrow.mockResolvedValue(makeReplyRow({ intent: 'interested' }));
      mockPrisma.replyDraft.create.mockResolvedValue({
        id: REPLY_DRAFT_ID,
        bodyText: 'Excited to share more details!',
      });
      mockAnthropicClient.messages.create.mockResolvedValue(
        makeToolUseResponse(
          makeCopilotOutput({
            intent: 'interested',
            draftBody: 'Excited to share more details!',
          }),
        ),
      );

      const result = await service.draftOnly(REPLY_ID);

      expect(result.replyDraftId).toBe(REPLY_DRAFT_ID);
      expect(result.bodyText).toBe('Excited to share more details!');
      expect(result.intent).toBe('interested');
      expect(mockPrisma.replyDraft.create).toHaveBeenCalled();
    });

    it('throws BadRequestException for intent=unsubscribe_intent (not eligible)', async () => {
      mockPrisma.reply.findUniqueOrThrow.mockResolvedValue(
        makeReplyRow({ intent: 'unsubscribe_intent' }),
      );

      await expect(service.draftOnly(REPLY_ID)).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException for intent=out_of_office (not eligible)', async () => {
      mockPrisma.reply.findUniqueOrThrow.mockResolvedValue(
        makeReplyRow({ intent: 'out_of_office' }),
      );

      await expect(service.draftOnly(REPLY_ID)).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException when intent is null', async () => {
      mockPrisma.reply.findUniqueOrThrow.mockResolvedValue(makeReplyRow({ intent: null }));

      await expect(service.draftOnly(REPLY_ID)).rejects.toThrow(BadRequestException);
    });
  });

  // ── Single Anthropic call assertion ─────────────────────────────────────────

  it('makes exactly one Anthropic call per analyse() invocation', async () => {
    mockAnthropicClient.messages.create.mockResolvedValue(makeToolUseResponse(makeCopilotOutput()));

    await service.analyse(REPLY_ID);

    expect(mockAnthropicClient.messages.create).toHaveBeenCalledTimes(1);
  });

  it('uses ANTHROPIC_CHAT_MODEL from ConfigService', async () => {
    mockAnthropicClient.messages.create.mockResolvedValue(makeToolUseResponse(makeCopilotOutput()));

    await service.analyse(REPLY_ID);

    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const callArgs = mockAnthropicClient.messages.create.mock.calls[0][0] as { model: string };
    expect(callArgs.model).toBe('claude-haiku-4-5-test');
  });

  it('uses max_tokens=800', async () => {
    mockAnthropicClient.messages.create.mockResolvedValue(makeToolUseResponse(makeCopilotOutput()));

    await service.analyse(REPLY_ID);

    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const callArgs = mockAnthropicClient.messages.create.mock.calls[0][0] as {
      max_tokens: number;
    };
    expect(callArgs.max_tokens).toBe(800);
  });
});
