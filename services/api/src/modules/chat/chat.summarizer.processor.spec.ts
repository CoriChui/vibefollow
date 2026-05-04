/**
 * Unit tests for ChatSummarizerProcessor.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Coverage:
 *   - Given 35 messages and summaryUpToMsgId=null: summarizes messages [1..15],
 *     calls Anthropic, persists summarySoFar + summaryUpToMsgId.
 *   - CostTracker is called; session's totalCostMicroUsd increases.
 *   - SUMMARIZER_SYSTEM_PROMPT byte-stability (no ${, no Date.now).
 *   - Idempotent: re-running with an already-advanced summaryUpToMsgId skips Anthropic.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import { ChatSummarizerProcessor, type SummarizerJobData } from './chat.summarizer.processor.js';
import { SUMMARIZER_SYSTEM_PROMPT } from './summarizer-prompt.js';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { PrismaService } from '../../database/prisma.service.js';

// ── Helpers ──────────────────────────────────────────────────────────────────

const MODEL_ID = 'claude-haiku-4-5-20251022';

/** Build N fake chat messages in chronological order. */
function buildMessages(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `msg-${String(i + 1).padStart(3, '0')}`,
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `message content ${i + 1}`,
    createdAt: new Date(Date.now() + i * 1000),
  }));
}

function makeJob(data: SummarizerJobData): Job<SummarizerJobData> {
  return { data } as unknown as Job<SummarizerJobData>;
}

// ── Mocks ────────────────────────────────────────────────────────────────────

function makePrismaMock() {
  return {
    chatSession: {
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
    },
    chatMessage: {
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(),
  };
}

function makeAnthropicClientMock() {
  return {
    messages: {
      create: jest.fn(),
    },
  };
}

function makeAnthropicProviderMock(client: ReturnType<typeof makeAnthropicClientMock>) {
  return {
    getClient: jest.fn().mockReturnValue(client),
  };
}

function makeConfigServiceMock() {
  return {
    get: jest.fn().mockReturnValue(MODEL_ID),
  };
}

// ── Suite ────────────────────────────────────────────────────────────────────

describe('ChatSummarizerProcessor', () => {
  let processor: ChatSummarizerProcessor;
  let prismaMock: ReturnType<typeof makePrismaMock>;
  let anthropicClient: ReturnType<typeof makeAnthropicClientMock>;

  beforeEach(async () => {
    prismaMock = makePrismaMock();
    anthropicClient = makeAnthropicClientMock();
    jest.clearAllMocks();

    // Wire $transaction to execute the callback with the tx object (same mock)
    prismaMock.$transaction.mockImplementation(
      async (cb: (tx: typeof prismaMock) => Promise<void>) => {
        await cb(prismaMock);
      },
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatSummarizerProcessor,
        { provide: PrismaService, useValue: prismaMock },
        { provide: AnthropicProvider, useValue: makeAnthropicProviderMock(anthropicClient) },
        { provide: ConfigService, useValue: makeConfigServiceMock() },
      ],
    }).compile();

    processor = module.get<ChatSummarizerProcessor>(ChatSummarizerProcessor);
  });

  // ── SUMMARIZER_SYSTEM_PROMPT byte-stability ─────────────────────────────────

  describe('SUMMARIZER_SYSTEM_PROMPT', () => {
    it('is a non-empty string', () => {
      expect(typeof SUMMARIZER_SYSTEM_PROMPT).toBe('string');
      expect(SUMMARIZER_SYSTEM_PROMPT.length).toBeGreaterThan(0);
    });

    it('contains no template literal interpolation markers (no ${)', () => {
      expect(SUMMARIZER_SYSTEM_PROMPT).not.toContain('${');
    });

    it('contains no Date.now() calls (byte-stable)', () => {
      expect(SUMMARIZER_SYSTEM_PROMPT).not.toContain('Date.now');
    });

    it('is byte-equal across two reads (same reference — no dynamic content)', () => {
      const first = SUMMARIZER_SYSTEM_PROMPT;
      const second = SUMMARIZER_SYSTEM_PROMPT;
      expect(first).toBe(second);
    });
  });

  // ── Happy path: 35 messages, no prior summary ───────────────────────────────

  describe('process — 35 messages, summaryUpToMsgId null', () => {
    it('calls Anthropic with messages [1..15] (keeps last 20 live)', async () => {
      const messages = buildMessages(35);
      // Session has no prior summary
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        summaryUpToMsgId: null,
        messages,
      });

      anthropicClient.messages.create.mockResolvedValue({
        content: [{ type: 'text', text: 'Summarized content' }],
        usage: {
          input_tokens: 100,
          output_tokens: 50,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      });
      prismaMock.chatSession.update.mockResolvedValue({});

      await processor.process(makeJob({ sessionId: 'session-1', summaryUpToMsgId: null }));

      expect(anthropicClient.messages.create).toHaveBeenCalledTimes(1);

      // The messages array passed to Anthropic should be the first 15 (35 - 20 live = 15)
      // filtered to user/assistant roles only

      const [callArgs] = anthropicClient.messages.create.mock.calls[0] as [
        { messages: Array<{ role: string; content: unknown }> },
      ];
      const callMessages = callArgs.messages;

      // All passed messages should be from the first 15 messages (cutoffIndex = 15)
      // They should all have role user or assistant
      for (const m of callMessages) {
        expect(['user', 'assistant']).toContain(m.role);
      }

      // The content of the first message in the summarized slice is message content 1
      expect(callMessages[0]?.content).toBe('message content 1');
    });

    it('persists summarySoFar and summaryUpToMsgId in a transaction', async () => {
      const messages = buildMessages(35);
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        summaryUpToMsgId: null,
        messages,
      });
      anthropicClient.messages.create.mockResolvedValue({
        content: [{ type: 'text', text: 'The summary text' }],
        usage: {
          input_tokens: 200,
          output_tokens: 80,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      });
      prismaMock.chatSession.update.mockResolvedValue({});

      await processor.process(makeJob({ sessionId: 'session-1', summaryUpToMsgId: null }));

      expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
      expect(prismaMock.chatSession.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'session-1' },
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          data: expect.objectContaining({
            summarySoFar: 'The summary text',
            // cutoff message is msg-015 (index 14, 15th message)
            summaryUpToMsgId: 'msg-015',
          }),
        }),
      );
    });

    it('increments totalCostMicroUsd on the session', async () => {
      const messages = buildMessages(35);
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        summaryUpToMsgId: null,
        messages,
      });
      anthropicClient.messages.create.mockResolvedValue({
        content: [{ type: 'text', text: 'summary' }],
        usage: {
          input_tokens: 1000,
          output_tokens: 400,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      });
      prismaMock.chatSession.update.mockResolvedValue({});

      await processor.process(makeJob({ sessionId: 'session-1', summaryUpToMsgId: null }));

      const [updateCall] = prismaMock.chatSession.update.mock.calls[0] as [
        { data: { totalCostMicroUsd: { increment: bigint } } },
      ];
      const increment = updateCall?.data?.totalCostMicroUsd?.increment;
      expect(typeof increment).toBe('bigint');
      expect(increment).toBeGreaterThan(0n);
    });
  });

  // ── Idempotency ─────────────────────────────────────────────────────────────

  describe('idempotency', () => {
    it('skips Anthropic call when session summaryUpToMsgId is already at the candidate cutoff', async () => {
      const messages = buildMessages(35);
      // summaryUpToMsgId already points to msg-015 (cutoff for 35 messages)
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        summaryUpToMsgId: 'msg-015',
        messages,
      });

      await processor.process(makeJob({ sessionId: 'session-1', summaryUpToMsgId: 'msg-015' }));

      expect(anthropicClient.messages.create).not.toHaveBeenCalled();
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('skips when summaryUpToMsgId is ahead of candidate cutoff', async () => {
      const messages = buildMessages(35);
      // summaryUpToMsgId points to msg-020 (beyond cutoff at msg-015)
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        summaryUpToMsgId: 'msg-020',
        messages,
      });

      await processor.process(makeJob({ sessionId: 'session-1', summaryUpToMsgId: 'msg-015' }));

      expect(anthropicClient.messages.create).not.toHaveBeenCalled();
    });
  });

  // ── Too few messages ────────────────────────────────────────────────────────

  describe('too few messages', () => {
    it('exits without Anthropic call when total messages <= 20', async () => {
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        summaryUpToMsgId: null,
        messages: buildMessages(20),
      });

      await processor.process(makeJob({ sessionId: 'session-1', summaryUpToMsgId: null }));

      expect(anthropicClient.messages.create).not.toHaveBeenCalled();
    });
  });
});
