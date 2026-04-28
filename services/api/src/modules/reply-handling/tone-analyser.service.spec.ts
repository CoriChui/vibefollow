/**
 * ToneAnalyserService unit tests.
 *
 * All external dependencies (PrismaService, ToneAnthropicProvider, ConfigService)
 * are mocked — no real API calls or DB queries.
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ToneAnalyserService } from './tone-analyser.service.js';
import { ToneAnthropicProvider } from './tone-anthropic.provider.js';
import { PrismaService } from '../../database/prisma.service.js';

// Mock parseEnv so tests don't require a real environment.
// The service also imports ToneClassificationSchema from the shared barrel, which we
// preserve by spreading the real module. `jest.requireActual` returns `any`; cast it
// to a typed record so the spread is safe under strict ESLint rules.
jest.mock('@ai-revenue-manager/shared', () => {
  const actual = jest.requireActual<typeof import('@ai-revenue-manager/shared')>(
    '@ai-revenue-manager/shared',
  );
  return {
    ...actual,
    parseEnv: jest.fn().mockReturnValue({ ANTHROPIC_DRAFT_MODEL: 'claude-sonnet-4-5-test' }),
  };
});

// ── Constants ─────────────────────────────────────────────────────────────────

const REPLY_ID = '00000000-0000-4000-8000-000000000010';
const TRACKED_USER_ID = '00000000-0000-4000-8000-000000000011';

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeToolUseResponse(tone: string, reasoning: string) {
  return {
    content: [
      {
        type: 'tool_use' as const,
        id: 'tool-use-1',
        name: 'classify_reply',
        input: { tone, reasoning },
      },
    ],
  };
}

function makeReplyRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: REPLY_ID,
    bodyText: 'Test reply body',
    trackedUserId: TRACKED_USER_ID,
    ...overrides,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('ToneAnalyserService', () => {
  let service: ToneAnalyserService;
  let mockPrisma: {
    reply: {
      findUnique: jest.Mock;
      update: jest.Mock;
    };
    trackedUser: {
      findUniqueOrThrow: jest.Mock;
      update: jest.Mock;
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
        update: jest.fn().mockResolvedValue({}),
      },
      trackedUser: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ traits: {} }),
        update: jest.fn().mockResolvedValue({}),
      },
      // Default $transaction implementation executes the callback synchronously with the same mock
      $transaction: jest
        .fn()
        .mockImplementation(async (cb: (tx: typeof mockPrisma) => Promise<unknown>) => {
          return cb(mockPrisma);
        }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ToneAnalyserService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ToneAnthropicProvider, useValue: mockToneAnthropicProvider },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().mockReturnValue('claude-sonnet-4-5-20250929'),
          },
        },
      ],
    }).compile();

    service = module.get<ToneAnalyserService>(ToneAnalyserService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // ── Positive classification ─────────────────────────────────────────────────

  it('positive tone: updates Reply with state=analysed, tone=positive, no TrackedUser update', async () => {
    mockAnthropicClient.messages.create.mockResolvedValue(
      makeToolUseResponse('positive', 'User expressed satisfaction'),
    );

    await service.analyse(REPLY_ID);

    expect(mockPrisma.reply.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: REPLY_ID },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          tone: 'positive',
          toneReasoning: 'User expressed satisfaction',
          state: 'analysed',
        }),
      }),
    );
    expect(mockPrisma.trackedUser.update).not.toHaveBeenCalled();
  });

  // ── Neutral classification ──────────────────────────────────────────────────

  it('neutral tone: updates Reply with state=analysed, tone=neutral, no TrackedUser update', async () => {
    mockAnthropicClient.messages.create.mockResolvedValue(
      makeToolUseResponse('neutral', 'Factual question with no valence'),
    );

    await service.analyse(REPLY_ID);

    expect(mockPrisma.reply.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: REPLY_ID },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          tone: 'neutral',
          state: 'analysed',
        }),
      }),
    );
    expect(mockPrisma.trackedUser.update).not.toHaveBeenCalled();
  });

  // ── Negative classification ─────────────────────────────────────────────────

  it('negative tone: updates Reply AND TrackedUser in transaction (negativelyRepliedAt, -25 score, unsubscribe_candidate)', async () => {
    mockAnthropicClient.messages.create.mockResolvedValue(
      makeToolUseResponse('negative', 'User expressed frustration'),
    );
    mockPrisma.trackedUser.findUniqueOrThrow.mockResolvedValue({
      traits: { existing_trait: 'value' },
    });

    await service.analyse(REPLY_ID);

    // Reply update
    expect(mockPrisma.reply.update).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ tone: 'negative', state: 'analysed' }),
      }),
    );

    // TrackedUser updated within same transaction
    expect(mockPrisma.trackedUser.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: TRACKED_USER_ID },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          engagementScore: { decrement: 25 },
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          traits: expect.objectContaining({
            existing_trait: 'value',
            unsubscribe_candidate: true,
          }),
        }),
      }),
    );

    // negativelyRepliedAt is set (a Date)
    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const negativelyRepliedAt = mockPrisma.trackedUser.update.mock.calls[0][0] as {
      data: { negativelyRepliedAt: unknown };
    };
    expect(negativelyRepliedAt.data.negativelyRepliedAt).toBeInstanceOf(Date);
  });

  // ── Anthropic non-tool_use response ────────────────────────────────────────

  it('Anthropic non-tool_use response: marks Reply.state=failed', async () => {
    // Claude returns a text block instead of a tool_use block
    mockAnthropicClient.messages.create.mockResolvedValue({
      content: [{ type: 'text', text: 'I cannot classify this.' }],
    });

    await service.analyse(REPLY_ID);

    expect(mockPrisma.reply.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { state: 'failed' } }),
    );
  });

  // ── Schema-mismatch tool_use ────────────────────────────────────────────────

  it('tool_use with invalid schema (bad tone value): marks Reply.state=failed', async () => {
    mockAnthropicClient.messages.create.mockResolvedValue(
      makeToolUseResponse('UNKNOWN_TONE', 'Some reasoning'),
    );

    await service.analyse(REPLY_ID);

    expect(mockPrisma.reply.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { state: 'failed' } }),
    );
    // Should not have called the full update with tone
    const updateCalls = mockPrisma.reply.update.mock.calls as Array<[{ data: { state: string } }]>;
    for (const [args] of updateCalls) {
      expect(args.data).not.toHaveProperty('tone', 'UNKNOWN_TONE');
    }
  });

  it('tool_use with missing reasoning: marks Reply.state=failed', async () => {
    mockAnthropicClient.messages.create.mockResolvedValue({
      content: [
        {
          type: 'tool_use',
          id: 'tu-1',
          name: 'classify_reply',
          input: { tone: 'positive' }, // missing reasoning
        },
      ],
    });

    await service.analyse(REPLY_ID);

    expect(mockPrisma.reply.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { state: 'failed' } }),
    );
  });

  // ── Anthropic API error ─────────────────────────────────────────────────────

  it('Anthropic API throws: marks Reply.state=failed, does not propagate error', async () => {
    mockAnthropicClient.messages.create.mockRejectedValue(new Error('rate limit'));

    // Must not throw
    await expect(service.analyse(REPLY_ID)).resolves.toBeUndefined();

    expect(mockPrisma.reply.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { state: 'failed' } }),
    );
  });

  // ── Reply not found ─────────────────────────────────────────────────────────

  it('Reply not found: returns without calling Anthropic or updating anything', async () => {
    mockPrisma.reply.findUnique.mockResolvedValue(null);

    await service.analyse(REPLY_ID);

    expect(mockAnthropicClient.messages.create).not.toHaveBeenCalled();
    expect(mockPrisma.reply.update).not.toHaveBeenCalled();
  });
});
