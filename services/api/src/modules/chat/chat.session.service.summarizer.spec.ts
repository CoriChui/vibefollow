/**
 * Unit tests for ChatSessionService debounced summarizer enqueue logic.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Coverage:
 *   - appendMessage at messageCount=31 enqueues exactly one job.
 *   - appendMessage at messageCount=32..40 does NOT enqueue more (debounce window active).
 *   - appendMessage at messageCount=41 enqueues another job (next 10-message window).
 */

import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { ChatSessionService } from './chat.session.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { CHAT_SUMMARIZER_QUEUE_NAME } from './chat.summarizer.processor.js';

// ── Mock factory ───────────────────────────────────────────────────────────────

function makePrismaMock() {
  return {
    chatSession: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    chatMessage: {
      create: jest.fn().mockResolvedValue({ id: 'msg-new' }),
      count: jest.fn(),
      findUnique: jest.fn(),
    },
  };
}

function makeQueueMock() {
  return {
    add: jest.fn().mockResolvedValue(undefined),
  };
}

// ── Setup helper ──────────────────────────────────────────────────────────────

async function buildService(
  prismaMock: ReturnType<typeof makePrismaMock>,
  queueMock: ReturnType<typeof makeQueueMock>,
): Promise<ChatSessionService> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      ChatSessionService,
      { provide: PrismaService, useValue: prismaMock },
      { provide: getQueueToken(CHAT_SUMMARIZER_QUEUE_NAME), useValue: queueMock },
    ],
  }).compile();

  return module.get<ChatSessionService>(ChatSessionService);
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('ChatSessionService — summarizer enqueue debounce', () => {
  let prismaMock: ReturnType<typeof makePrismaMock>;
  let queueMock: ReturnType<typeof makeQueueMock>;
  let service: ChatSessionService;

  const SESSION_ID = 'session-abc';
  const BASE_INPUT = { sessionId: SESSION_ID, role: 'user' as const, content: 'Hello' };

  beforeEach(async () => {
    prismaMock = makePrismaMock();
    queueMock = makeQueueMock();
    jest.clearAllMocks();

    prismaMock.chatSession.update.mockResolvedValue({});
    prismaMock.chatMessage.create.mockResolvedValue({ id: 'msg-new' });

    service = await buildService(prismaMock, queueMock);
  });

  // ── messageCount = 31 (first enqueue) ──────────────────────────────────────

  it('enqueues exactly one job at messageCount=31 (no prior summary)', async () => {
    // After creating the new message, count returns 31.
    prismaMock.chatMessage.count.mockResolvedValue(31);
    // No prior summary
    prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({ summaryUpToMsgId: null });

    await service.appendMessage(BASE_INPUT);

    expect(queueMock.add).toHaveBeenCalledTimes(1);
    expect(queueMock.add).toHaveBeenCalledWith(
      'summarize',
      { sessionId: SESSION_ID, summaryUpToMsgId: null },
      { jobId: `${SESSION_ID}:31` },
    );
  });

  // ── messageCount = 32..40 (debounce — still in same 10-message window) ─────

  it.each([32, 33, 34, 35, 36, 37, 38, 39, 40])(
    'does NOT enqueue at messageCount=%i when summaryUpToMsgId is at index 0 (sinceLastSummary < 10)',
    async (count) => {
      prismaMock.chatMessage.count.mockResolvedValue(count);
      // summaryUpToMsgId points to msg-pivot; sinceLastSummary = count - 21 < 10
      // (21 messages were summarized: 0 + 21 = count - (count-21) = 21 so far)
      // We set lastSummaryAt = count - 9 so sinceLastSummary = 9 < 10.
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        summaryUpToMsgId: 'msg-pivot',
      });
      // The pivot message's createdAt
      prismaMock.chatMessage.findUnique.mockResolvedValue({ createdAt: new Date(0) });
      // count of messages up to pivot = count - 9 (sinceLastSummary = 9 < 10 → no enqueue)
      prismaMock.chatMessage.count
        .mockResolvedValueOnce(count) // first call: total message count
        .mockResolvedValueOnce(count - 9); // second call: messages up to summaryUpToMsgId

      await service.appendMessage(BASE_INPUT);

      expect(queueMock.add).not.toHaveBeenCalled();
    },
  );

  // ── messageCount = 41 (next 10-message window) ────────────────────────────

  it('enqueues a new job at messageCount=41 when sinceLastSummary reaches 10', async () => {
    // First summarization happened when count was 31; now we're at 41.
    // summaryUpToMsgId points to some message; lastSummaryAt = 31 → sinceLastSummary = 10.
    prismaMock.chatMessage.count
      .mockResolvedValueOnce(41) // total message count
      .mockResolvedValueOnce(31); // messages up to summaryUpToMsgId

    prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
      summaryUpToMsgId: 'msg-031',
    });
    prismaMock.chatMessage.findUnique.mockResolvedValue({ createdAt: new Date(1000) });

    await service.appendMessage(BASE_INPUT);

    expect(queueMock.add).toHaveBeenCalledTimes(1);
    expect(queueMock.add).toHaveBeenCalledWith(
      'summarize',
      { sessionId: SESSION_ID, summaryUpToMsgId: 'msg-031' },
      { jobId: `${SESSION_ID}:41` },
    );
  });

  // ── messageCount ≤ 30 (below threshold) ────────────────────────────────────

  it('does not enqueue when messageCount is 30 (at threshold boundary)', async () => {
    prismaMock.chatMessage.count.mockResolvedValue(30);
    prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({ summaryUpToMsgId: null });

    await service.appendMessage(BASE_INPUT);

    expect(queueMock.add).not.toHaveBeenCalled();
  });

  it('does not enqueue when messageCount is 20', async () => {
    prismaMock.chatMessage.count.mockResolvedValue(20);
    prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({ summaryUpToMsgId: null });

    await service.appendMessage(BASE_INPUT);

    expect(queueMock.add).not.toHaveBeenCalled();
  });
});
