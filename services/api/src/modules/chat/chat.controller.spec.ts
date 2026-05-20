/**
 * Unit tests for ChatController.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { DateTime } from 'luxon';
import { ChatController } from './chat.controller.js';
import { ChatSessionService } from './chat.session.service.js';
import { ChatOrchestrator } from './chat.orchestrator.js';
import { ChatBudgetService } from './chat.budget.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';

// ── Helpers ────────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const FOUNDER_ID = '00000000-0000-4000-8000-000000000002';
const SESSION_ID = '00000000-0000-4000-8000-000000000003';

const mockFounder: FounderWithoutPassword = {
  id: FOUNDER_ID,
  email: 'founder@example.com',
  googleSub: null,
  name: 'Test Founder',
  avatarUrl: null,
  status: 'active',
  lastLoginAt: null,
  plan: 'trial',
  planExpiresAt: null,
  planAnniversary: null,
  stripeCustomerId: null,
  chatFirstUiMode: true,
  createdAt: new Date('2025-01-01T00:00:00Z'),
  updatedAt: new Date('2025-01-01T00:00:00Z'),
};

function makeSessionRow(
  overrides: Partial<{
    id: string;
    projectId: string | null;
    title: string | null;
    createdAt: Date;
    updatedAt: Date;
  }> = {},
) {
  return {
    id: SESSION_ID,
    projectId: PROJECT_ID,
    title: null,
    createdAt: new Date('2025-01-01T00:00:00Z'),
    updatedAt: new Date('2025-01-01T00:00:00Z'),
    ...overrides,
  };
}

// ── Mock factories ─────────────────────────────────────────────────────────────

function makeSessionServiceMock() {
  return {
    findOrCreateActive: jest.fn<Promise<string>, [string, string]>(),
    appendMessage: jest.fn(),
    bumpUsage: jest.fn(),
    validateProjectBinding: jest.fn(),
    loadWindow: jest.fn(),
  };
}

function makeOrchestratorMock() {
  return {
    run: jest.fn(),
  };
}

function makeBudgetServiceMock() {
  return {
    preflight: jest.fn(),
    recordSpend: jest.fn(),
  };
}

function makePrismaMock() {
  return {
    chatSession: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
    },
  };
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('ChatController', () => {
  let controller: ChatController;
  let sessionService: ReturnType<typeof makeSessionServiceMock>;
  let orchestrator: ReturnType<typeof makeOrchestratorMock>;
  let budgetService: ReturnType<typeof makeBudgetServiceMock>;
  let prisma: ReturnType<typeof makePrismaMock>;

  beforeEach(async () => {
    sessionService = makeSessionServiceMock();
    orchestrator = makeOrchestratorMock();
    budgetService = makeBudgetServiceMock();
    prisma = makePrismaMock();
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ChatController],
      providers: [
        { provide: ChatSessionService, useValue: sessionService },
        { provide: ChatOrchestrator, useValue: orchestrator },
        { provide: ChatBudgetService, useValue: budgetService },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    controller = module.get<ChatController>(ChatController);
  });

  // ── POST /sessions ─────────────────────────────────────────────────────────

  describe('createSession', () => {
    it('creates a session row and returns { data: { session } } envelope', async () => {
      const sessionRow = makeSessionRow();
      prisma.chatSession.create.mockResolvedValue(sessionRow);

      const result = await controller.createSession(mockFounder, { projectId: PROJECT_ID });

      expect(prisma.chatSession.create).toHaveBeenCalledTimes(1);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const createData = prisma.chatSession.create.mock.calls[0][0].data as {
        founderId: string;
        projectId: string;
      };
      expect(createData.founderId).toBe(FOUNDER_ID);
      expect(createData.projectId).toBe(PROJECT_ID);

      expect(result).toHaveProperty('data.session.id', SESSION_ID);
      expect(result.data.session.projectId).toBe(PROJECT_ID);
    });

    it('serializes createdAt / updatedAt as ISO strings', async () => {
      const sessionRow = makeSessionRow();
      prisma.chatSession.create.mockResolvedValue(sessionRow);

      const result = await controller.createSession(mockFounder, { projectId: PROJECT_ID });

      expect(typeof result.data.session.createdAt).toBe('string');
      expect(typeof result.data.session.updatedAt).toBe('string');
    });

    it('passes founderId from JWT token, not from body', async () => {
      const sessionRow = makeSessionRow();
      prisma.chatSession.create.mockResolvedValue(sessionRow);

      await controller.createSession(mockFounder, { projectId: PROJECT_ID });

      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const createData = prisma.chatSession.create.mock.calls[0][0].data as { founderId: string };
      expect(createData.founderId).toBe(FOUNDER_ID);
    });
  });

  // ── GET /sessions/active ───────────────────────────────────────────────────

  describe('getActiveSession', () => {
    it('reuses existing session when within 24h window', async () => {
      sessionService.findOrCreateActive.mockResolvedValue(SESSION_ID);

      const now = new Date();
      const sessionRow = makeSessionRow({ updatedAt: now });
      prisma.chatSession.findUnique.mockResolvedValue(sessionRow);

      const result = await controller.getActiveSession(mockFounder, PROJECT_ID);

      expect(sessionService.findOrCreateActive).toHaveBeenCalledWith(FOUNDER_ID, PROJECT_ID);
      expect(result.data.session).not.toBeNull();
      expect(result.data.session?.id).toBe(SESSION_ID);
    });

    it('returns null session if findUnique returns null (edge case)', async () => {
      sessionService.findOrCreateActive.mockResolvedValue(SESSION_ID);
      prisma.chatSession.findUnique.mockResolvedValue(null);

      const result = await controller.getActiveSession(mockFounder, PROJECT_ID);

      expect(result.data.session).toBeNull();
    });

    it('creates new session when 24h window has expired', async () => {
      // findOrCreateActive returns a new session ID — the 24h logic is inside ChatSessionService
      const newSessionId = '00000000-0000-4000-8000-000000000099';
      sessionService.findOrCreateActive.mockResolvedValue(newSessionId);

      const newSessionRow = makeSessionRow({
        id: newSessionId,
        updatedAt: new Date(),
      });
      prisma.chatSession.findUnique.mockResolvedValue(newSessionRow);

      const result = await controller.getActiveSession(mockFounder, PROJECT_ID);

      expect(result.data.session?.id).toBe(newSessionId);
    });
  });

  // ── GET /sessions/:id ──────────────────────────────────────────────────────

  describe('getSession', () => {
    it('returns session with last 20 messages in { data } envelope', async () => {
      const messages = Array.from({ length: 5 }, (_, i) => ({
        id: `msg-${i}`,
        role: 'user',
        content: `message ${i}`,
        createdAt: new Date('2025-01-01T00:00:00Z'),
      }));

      prisma.chatSession.findFirst.mockResolvedValue({
        ...makeSessionRow(),
        messages,
      });

      const result = await controller.getSession(mockFounder, SESSION_ID);

      expect(result.data.session.id).toBe(SESSION_ID);
      expect(result.data.messages).toHaveLength(5);
    });

    it('throws 404 if session not found or not owned by founder', async () => {
      prisma.chatSession.findFirst.mockResolvedValue(null);

      await expect(controller.getSession(mockFounder, SESSION_ID)).rejects.toThrow(HttpException);
    });

    it('queries session with founderId scope to prevent cross-founder access', async () => {
      prisma.chatSession.findFirst.mockResolvedValue({
        ...makeSessionRow(),
        messages: [],
      });

      await controller.getSession(mockFounder, SESSION_ID);

      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const where = prisma.chatSession.findFirst.mock.calls[0][0].where as {
        id: string;
        founderId: string;
      };
      expect(where.founderId).toBe(FOUNDER_ID);
      expect(where.id).toBe(SESSION_ID);
    });
  });

  // ── POST /sessions/:id/messages (SSE) ────────────────────────────────────

  describe('streamMessage (budget preflight)', () => {
    it('returns an Observable without throwing synchronously', () => {
      // Set up enough mocks for the stream not to blow up immediately
      budgetService.preflight.mockResolvedValue(undefined);
      prisma.chatSession.findFirst.mockResolvedValue(makeSessionRow());
      sessionService.appendMessage.mockResolvedValue('msg-1');
      orchestrator.run.mockResolvedValue({
        messages: [{ role: 'assistant', content: 'Hi!' }],
        usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
      });
      budgetService.recordSpend.mockResolvedValue(undefined);
      sessionService.bumpUsage.mockResolvedValue(undefined);

      const obs = controller.streamMessage(mockFounder, SESSION_ID, {
        text: 'Hello',
        pageContext: { kind: 'none' },
      });

      // Must return an Observable
      expect(obs).toBeDefined();
      expect(typeof obs.subscribe).toBe('function');
    });

    it('emits error event when budget preflight throws 429', (done) => {
      budgetService.preflight.mockRejectedValue(
        new HttpException(
          { errors: [{ code: 'cap_exceeded', message: 'Budget reached.' }] },
          HttpStatus.TOO_MANY_REQUESTS,
        ),
      );

      const obs = controller.streamMessage(mockFounder, SESSION_ID, {
        text: 'Hello',
        pageContext: { kind: 'none' },
      });

      obs.subscribe({
        next: () => {
          // We expect the observable to error, not emit
        },
        error: (err: unknown) => {
          expect(err).toBeInstanceOf(HttpException);
          const ex = err as HttpException;
          expect(ex.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
          done();
        },
        complete: () => {
          done(new Error('Expected error, not complete'));
        },
      });
    });

    it('emits text_delta, usage, done when orchestrator succeeds', (done) => {
      budgetService.preflight.mockResolvedValue(undefined);
      prisma.chatSession.findFirst.mockResolvedValue(makeSessionRow());
      sessionService.appendMessage.mockResolvedValue('msg-1');
      orchestrator.run.mockResolvedValue({
        messages: [
          { role: 'user', content: 'Hi' },
          { role: 'assistant', content: 'Hello!' },
        ],
        usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 10, cacheWriteTokens: 5 },
      });
      sessionService.bumpUsage.mockResolvedValue(undefined);
      budgetService.recordSpend.mockResolvedValue(undefined);

      const obs = controller.streamMessage(mockFounder, SESSION_ID, {
        text: 'Hi',
        pageContext: { kind: 'none' },
      });

      const emitted: unknown[] = [];
      obs.subscribe({
        next: (msg: { data: string }) => {
          emitted.push(JSON.parse(msg.data));
        },
        error: done,
        complete: () => {
          const types = (emitted as { type: string }[]).map((e) => e.type);
          expect(types).toContain('text_delta');
          expect(types).toContain('usage');
          expect(types).toContain('done');
          done();
        },
      });
    }, 5000);
  });

  // ── POST /sessions/:id/confirmations ──────────────────────────────────────

  describe('confirmAction', () => {
    it('returns { data: { confirmed: true, tokenSignedAt } } when session belongs to founder', async () => {
      prisma.chatSession.findFirst.mockResolvedValue({ id: SESSION_ID });

      const result = await controller.confirmAction(mockFounder, SESSION_ID, {
        token: 'some-token.hmac',
      });

      expect(result.data.confirmed).toBe(true);
      expect(result.data.tokenSignedAt).toBeInstanceOf(Date);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const where = prisma.chatSession.findFirst.mock.calls[0][0].where as {
        id: string;
        founderId: string;
      };
      expect(where.id).toBe(SESSION_ID);
      expect(where.founderId).toBe(FOUNDER_ID);
    });

    it('throws 404 when session is not found or not owned by founder', async () => {
      prisma.chatSession.findFirst.mockResolvedValue(null);

      await expect(
        controller.confirmAction(mockFounder, SESSION_ID, { token: 'some-token.hmac' }),
      ).rejects.toThrow(HttpException);
    });

    it('prevents cross-founder access by scoping findFirst with founderId', async () => {
      prisma.chatSession.findFirst.mockResolvedValue(null);

      try {
        await controller.confirmAction(mockFounder, SESSION_ID, { token: 'some-token.hmac' });
      } catch {
        // expected
      }

      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const where = prisma.chatSession.findFirst.mock.calls[0][0].where as {
        id: string;
        founderId: string;
      };
      expect(where.founderId).toBe(FOUNDER_ID);
    });
  });

  // ── DateTime utility ───────────────────────────────────────────────────────

  describe('date formatting', () => {
    it('formats createdAt as UTC ISO string', async () => {
      const sessionRow = makeSessionRow({
        createdAt: new Date('2025-06-15T12:30:00Z'),
      });
      prisma.chatSession.create.mockResolvedValue(sessionRow);

      const result = await controller.createSession(mockFounder, { projectId: PROJECT_ID });

      const dt = DateTime.fromISO(result.data.session.createdAt, { zone: 'UTC' });
      expect(dt.isValid).toBe(true);
      expect(dt.hour).toBe(12);
    });
  });
});
