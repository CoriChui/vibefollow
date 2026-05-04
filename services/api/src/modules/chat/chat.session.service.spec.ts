/**
 * Unit tests for ChatSessionService.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { UnprocessableEntityException } from '@nestjs/common';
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
      create: jest.fn(),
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

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('ChatSessionService', () => {
  let service: ChatSessionService;
  let prismaMock: ReturnType<typeof makePrismaMock>;
  let queueMock: ReturnType<typeof makeQueueMock>;

  beforeEach(async () => {
    prismaMock = makePrismaMock();
    queueMock = makeQueueMock();
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatSessionService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: getQueueToken(CHAT_SUMMARIZER_QUEUE_NAME), useValue: queueMock },
      ],
    }).compile();

    service = module.get<ChatSessionService>(ChatSessionService);
  });

  // ── findOrCreateActive ──────────────────────────────────────────────────────

  describe('findOrCreateActive', () => {
    it('returns existing session id when session is within 24h window', async () => {
      prismaMock.chatSession.findFirst.mockResolvedValue({
        id: 'existing-session',
        projectId: 'proj-1',
      });

      const id = await service.findOrCreateActive('founder-1', 'proj-1');

      expect(id).toBe('existing-session');
      expect(prismaMock.chatSession.create).not.toHaveBeenCalled();
    });

    it('creates a new session when no active session exists', async () => {
      prismaMock.chatSession.findFirst.mockResolvedValue(null);
      prismaMock.chatSession.create.mockResolvedValue({ id: 'new-session' });

      const id = await service.findOrCreateActive('founder-1', 'proj-1');

      expect(id).toBe('new-session');
      expect(prismaMock.chatSession.create).toHaveBeenCalledTimes(1);
    });

    it('passes the 24h cutoff in the findFirst query', async () => {
      prismaMock.chatSession.findFirst.mockResolvedValue(null);
      prismaMock.chatSession.create.mockResolvedValue({ id: 'new-session' });

      await service.findOrCreateActive('founder-1', 'proj-1');

      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const query = prismaMock.chatSession.findFirst.mock.calls[0]?.[0] as {
        where: { lastActiveAt: { gte: Date } };
      };
      const cutoff = query?.where?.lastActiveAt?.gte;

      expect(cutoff).toBeInstanceOf(Date);
      // Cutoff should be approximately 24 hours ago
      const diffMs = Date.now() - cutoff.getTime();
      const diffHours = diffMs / (1000 * 60 * 60);
      expect(diffHours).toBeCloseTo(24, 0);
    });
  });

  // ── validateProjectBinding ──────────────────────────────────────────────────

  describe('validateProjectBinding', () => {
    it('does not throw when projectId matches', async () => {
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        projectId: 'proj-1',
      });

      await expect(service.validateProjectBinding('session-1', 'proj-1')).resolves.toBeUndefined();
    });

    it('does not throw when session projectId is null (new session)', async () => {
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        projectId: null,
      });

      await expect(service.validateProjectBinding('session-1', 'proj-1')).resolves.toBeUndefined();
    });

    it('throws UnprocessableEntityException on projectId mismatch', async () => {
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        projectId: 'proj-DIFFERENT',
      });

      await expect(service.validateProjectBinding('session-1', 'proj-1')).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
    });

    it('mismatch exception has code session_project_mismatch', async () => {
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        projectId: 'proj-DIFFERENT',
      });

      try {
        await service.validateProjectBinding('session-1', 'proj-1');
        fail('should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(UnprocessableEntityException);
        const ex = err as UnprocessableEntityException;
        const response = ex.getResponse() as { code: string };
        expect(response.code).toBe('session_project_mismatch');
      }
    });
  });

  // ── loadWindow ──────────────────────────────────────────────────────────────

  describe('loadWindow', () => {
    it('returns up to N=20 messages in chronological order', async () => {
      const messages = Array.from({ length: 20 }, (_, i) => ({
        role: 'user',
        content: `message ${i}`,
      }));

      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        projectId: 'proj-1',
        summarySoFar: 'Some summary',
        messages,
      });

      const window = await service.loadWindow('session-1');

      expect(window.messages).toHaveLength(20);
      expect(window.summarySoFar).toBe('Some summary');
      expect(window.projectId).toBe('proj-1');
    });

    it('returns summarySoFar from the session', async () => {
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        projectId: 'proj-1',
        summarySoFar: 'This is the summary.',
        messages: [],
      });

      const window = await service.loadWindow('session-1');

      expect(window.summarySoFar).toBe('This is the summary.');
    });

    it('returns null summarySoFar when not set', async () => {
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        projectId: 'proj-1',
        summarySoFar: null,
        messages: [],
      });

      const window = await service.loadWindow('session-1');

      expect(window.summarySoFar).toBeNull();
    });

    it('queries messages with take: 20 and orderBy createdAt desc', async () => {
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({
        projectId: 'proj-1',
        summarySoFar: null,
        messages: [],
      });

      await service.loadWindow('session-1');

      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const query = prismaMock.chatSession.findUniqueOrThrow.mock.calls[0]?.[0] as {
        select: { messages: { take: number; orderBy: { createdAt: string } } };
      };
      expect(query?.select?.messages?.take).toBe(20);
      expect(query?.select?.messages?.orderBy?.createdAt).toBe('desc');
    });
  });

  // ── appendMessage ───────────────────────────────────────────────────────────

  describe('appendMessage', () => {
    it('creates a message and touches lastActiveAt', async () => {
      prismaMock.chatMessage.create.mockResolvedValue({ id: 'msg-1' });
      prismaMock.chatSession.update.mockResolvedValue({});
      // maybeEnqueueSummarization: 5 messages → below threshold, no enqueue
      prismaMock.chatMessage.count.mockResolvedValue(5);
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({ summaryUpToMsgId: null });

      const msgId = await service.appendMessage({
        sessionId: 'session-1',
        role: 'user',
        content: 'Hello',
      });

      expect(msgId).toBe('msg-1');
      expect(prismaMock.chatSession.update).toHaveBeenCalledWith({
        where: { id: 'session-1' },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ lastActiveAt: expect.any(Date) }),
      });
    });

    it('does not enqueue when messageCount is at or below 30', async () => {
      prismaMock.chatMessage.create.mockResolvedValue({ id: 'msg-1' });
      prismaMock.chatSession.update.mockResolvedValue({});
      prismaMock.chatMessage.count.mockResolvedValue(30);
      prismaMock.chatSession.findUniqueOrThrow.mockResolvedValue({ summaryUpToMsgId: null });

      await service.appendMessage({ sessionId: 'session-1', role: 'user', content: 'Hello' });

      expect(queueMock.add).not.toHaveBeenCalled();
    });
  });
});
