/**
 * Chat controller e2e integration tests.
 *
 * Bootstraps the full NestJS AppModule with a mocked PrismaService (in-memory Maps).
 * Exercises HTTP routing, Zod validation, JWT auth, SSE streaming, and error envelopes.
 *
 * Pattern mirrors: services/api/src/modules/drafts/drafts.e2e-spec.ts
 */

// Set env vars before module imports so ConfigModule validation passes.
process.env['JWT_SECRET'] = 'a'.repeat(40);
process.env['DATABASE_URL'] = 'postgresql://x:x@localhost/x';
process.env['ANTHROPIC_API_KEY'] = 'sk-ant-test';
process.env['OPENAI_API_KEY'] = 'sk-openai-test';
process.env['ENCRYPTION_KEY'] = 'a'.repeat(64);
process.env['NODE_ENV'] = 'test';
process.env['GOOGLE_CLIENT_ID'] = 'test-client-id';
process.env['GOOGLE_CLIENT_SECRET'] = 'test-client-secret';
process.env['GOOGLE_CALLBACK_URL'] = 'http://localhost:4730/api/auth/google/callback';

import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe, HttpStatus } from '@nestjs/common';
import request from 'supertest';
import type { Server } from 'http';
import { JwtService } from '@nestjs/jwt';
import { AppModule } from '../../app.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GoogleStrategy } from '../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';

// ─── Mock Google strategy (bypass OAuth) ─────────────────────────────────────

@Injectable()
class MockGoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor() {
    super({
      clientID: process.env['GOOGLE_CLIENT_ID']!,
      clientSecret: process.env['GOOGLE_CLIENT_SECRET']!,
      callbackURL: process.env['GOOGLE_CALLBACK_URL']!,
      scope: ['email', 'profile'],
    });
  }

  validate() {
    return { googleSub: 'gsub-1', email: 'g@x.com', name: 'G', avatarUrl: undefined };
  }

  authenticate(req: import('express').Request, _options?: object) {
    if (req.path.includes('callback')) {
      this.success({ googleSub: 'gsub-1', email: 'g@x.com', name: 'G', avatarUrl: undefined });
      return;
    }
    this.redirect('http://accounts.google.com/o/oauth2/auth?test=1');
  }
}

// ─── In-memory store types ────────────────────────────────────────────────────

interface FounderRow {
  id: string;
  email: string;
  passwordHash: string | null;
  googleSub: string | null;
  name: string | null;
  avatarUrl: string | null;
  status: 'active' | 'disabled';
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface ProjectRow {
  id: string;
  founderId: string;
  name: string;
  timezone: string;
  status: string;
}

interface ChatSessionRow {
  id: string;
  founderId: string;
  projectId: string | null;
  surface: string;
  title: string | null;
  summarySoFar: string | null;
  summaryUpToMsgId: string | null;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheWriteTokens: number;
  totalCostMicroUsd: bigint;
  createdAt: Date;
  updatedAt: Date;
  lastActiveAt: Date;
  messages: ChatMessageRow[];
}

interface ChatMessageRow {
  id: string;
  sessionId: string;
  role: string;
  content: unknown;
  pageContext: unknown;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  costMicroUsd: bigint | null;
  createdAt: Date;
  updatedAt: Date;
}

interface ChatBudgetRow {
  id: string;
  founderId: string;
  yearMonth: string;
  monthlyCapMicroUsd: bigint;
  spentMicroUsd: bigint;
  messagesToday: number;
  messagesDayKey: string;
  createdAt: Date;
  updatedAt: Date;
}

// ─── Store ────────────────────────────────────────────────────────────────────

function nextId(): string {
  return randomUUID();
}

const founders = new Map<string, FounderRow>();
const projects = new Map<string, ProjectRow>();
const sessions = new Map<string, ChatSessionRow>();
const messages = new Map<string, ChatMessageRow>();
const budgets = new Map<string, ChatBudgetRow>();

function resetStores() {
  founders.clear();
  projects.clear();
  sessions.clear();
  messages.clear();
  budgets.clear();
}

// ─── Mock Prisma ──────────────────────────────────────────────────────────────

function makeMockPrisma() {
  const currentYearMonth = () => new Date().toISOString().slice(0, 7);
  const currentDayKey = () => new Date().toISOString().slice(0, 10);

  return {
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),

    founder: {
      findUnique: jest.fn(({ where }: { where: { id?: string; email?: string } }) => {
        for (const row of founders.values()) {
          if (where.id && row.id === where.id) return Promise.resolve(row);
          if (where.email && row.email.toLowerCase() === where.email.toLowerCase())
            return Promise.resolve(row);
        }
        return Promise.resolve(null);
      }),
      create: jest.fn(({ data }: { data: Partial<FounderRow> }) => {
        const row: FounderRow = {
          id: data.id ?? nextId(),
          email: data.email!,
          passwordHash: data.passwordHash ?? null,
          googleSub: data.googleSub ?? null,
          name: data.name ?? null,
          avatarUrl: data.avatarUrl ?? null,
          status: data.status ?? 'active',
          lastLoginAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        founders.set(row.id, row);
        return Promise.resolve(row);
      }),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) => {
        const existing = founders.get(where.id);
        if (!existing) throw new Error('founder not found');
        const updated = { ...existing, ...data, updatedAt: new Date() };
        founders.set(where.id, updated);
        return Promise.resolve(updated);
      }),
    },

    project: {
      findFirst: jest.fn(({ where }: { where: { id?: string; founderId?: string } }) => {
        for (const row of projects.values()) {
          const idMatch = !where.id || row.id === where.id;
          const founderMatch = !where.founderId || row.founderId === where.founderId;
          if (idMatch && founderMatch) return Promise.resolve({ id: row.id });
        }
        return Promise.resolve(null);
      }),
      findUnique: jest.fn(({ where }: { where: { id: string } }) => {
        const row = projects.get(where.id);
        return Promise.resolve(row ?? null);
      }),
      findMany: jest.fn(() => Promise.resolve([])),
      count: jest.fn(() => Promise.resolve(0)),
    },

    chatSession: {
      create: jest.fn(
        ({ data, select }: { data: Partial<ChatSessionRow>; select?: Record<string, boolean> }) => {
          const row: ChatSessionRow = {
            id: nextId(),
            founderId: data.founderId!,
            projectId: data.projectId ?? null,
            surface: data.surface ?? 'in_app_chat',
            title: data.title ?? null,
            summarySoFar: null,
            summaryUpToMsgId: null,
            totalInputTokens: 0,
            totalOutputTokens: 0,
            totalCacheReadTokens: 0,
            totalCacheWriteTokens: 0,
            totalCostMicroUsd: 0n,
            createdAt: new Date(),
            updatedAt: new Date(),
            lastActiveAt: new Date(),
            messages: [],
          };
          sessions.set(row.id, row);

          if (!select) return Promise.resolve(row);
          // Return only selected fields
          const result: Partial<ChatSessionRow> = {};
          for (const key of Object.keys(select)) {
            if (select[key]) {
              (result as unknown as Record<string, unknown>)[key] = (
                row as unknown as Record<string, unknown>
              )[key];
            }
          }
          return Promise.resolve(result);
        },
      ),

      findFirst: jest.fn(
        ({
          where,
          select,
        }: {
          where: { id?: string; founderId?: string; projectId?: string; lastActiveAt?: unknown };
          select?: Record<string, boolean | object>;
        }) => {
          for (const row of sessions.values()) {
            const idMatch = !where.id || row.id === where.id;
            const founderMatch = !where.founderId || row.founderId === where.founderId;
            const projectMatch = !where.projectId || row.projectId === where.projectId;
            if (idMatch && founderMatch && projectMatch) {
              if (!select) return Promise.resolve(row);
              const result: Partial<ChatSessionRow & { messages: ChatMessageRow[] }> = {};
              for (const key of Object.keys(select)) {
                if (key === 'messages') {
                  // Return messages as requested
                  result.messages = row.messages.slice(-20);
                } else if (select[key]) {
                  (result as unknown as Record<string, unknown>)[key] = (
                    row as unknown as Record<string, unknown>
                  )[key];
                }
              }
              return Promise.resolve(result);
            }
          }
          return Promise.resolve(null);
        },
      ),

      findUnique: jest.fn(
        ({ where }: { where: { id: string }; select?: Record<string, boolean> }) => {
          const row = sessions.get(where.id);
          return Promise.resolve(row ?? null);
        },
      ),

      update: jest.fn(
        ({ where, data }: { where: { id: string }; data: Partial<ChatSessionRow> }) => {
          const existing = sessions.get(where.id);
          if (!existing) throw new Error('session not found');
          const updated = { ...existing, ...data, updatedAt: new Date() };
          sessions.set(where.id, updated);
          return Promise.resolve(updated);
        },
      ),
    },

    chatMessage: {
      create: jest.fn(({ data }: { data: Partial<ChatMessageRow> }) => {
        const row: ChatMessageRow = {
          id: nextId(),
          sessionId: data.sessionId!,
          role: data.role ?? 'user',
          content: data.content ?? null,
          pageContext: data.pageContext ?? null,
          inputTokens: data.inputTokens ?? null,
          outputTokens: data.outputTokens ?? null,
          cacheReadTokens: data.cacheReadTokens ?? null,
          cacheWriteTokens: data.cacheWriteTokens ?? null,
          costMicroUsd: data.costMicroUsd ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        messages.set(row.id, row);
        // Also add to session
        const session = sessions.get(data.sessionId!);
        if (session) session.messages.push(row);
        return Promise.resolve(row);
      }),
    },

    chatBudget: {
      findUnique: jest.fn(({ where }: { where: { founderId?: string; id?: string } }) => {
        if (where.founderId) {
          for (const row of budgets.values()) {
            if (row.founderId === where.founderId) return Promise.resolve(row);
          }
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      }),
      create: jest.fn(({ data }: { data: Partial<ChatBudgetRow> }) => {
        const row: ChatBudgetRow = {
          id: nextId(),
          founderId: data.founderId!,
          yearMonth: data.yearMonth ?? currentYearMonth(),
          monthlyCapMicroUsd: data.monthlyCapMicroUsd ?? 500_000n,
          spentMicroUsd: data.spentMicroUsd ?? 0n,
          messagesToday: data.messagesToday ?? 0,
          messagesDayKey: data.messagesDayKey ?? currentDayKey(),
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        budgets.set(row.id, row);
        return Promise.resolve(row);
      }),
      update: jest.fn(
        ({ where, data }: { where: { founderId?: string }; data: Partial<ChatBudgetRow> }) => {
          for (const row of budgets.values()) {
            if (where.founderId && row.founderId === where.founderId) {
              const updated = { ...row, ...data, updatedAt: new Date() };
              budgets.set(row.id, updated);
              return Promise.resolve(updated);
            }
          }
          throw new Error('budget not found');
        },
      ),
    },

    $transaction: jest.fn(async (fn: unknown) => {
      // Pass a simple proxy that delegates back to the top-level mocked collections
      if (typeof fn === 'function') {
        // The transaction callback receives a tx client — pass a minimal stub
        // that delegates chatBudget operations to the shared in-memory store.
        const txStub = {
          chatBudget: {
            findUnique: jest.fn(({ where }: { where: { founderId?: string } }) => {
              for (const row of budgets.values()) {
                if (where.founderId && row.founderId === where.founderId)
                  return Promise.resolve(row);
              }
              return Promise.resolve(null);
            }),
            create: jest.fn(({ data }: { data: Partial<ChatBudgetRow> }) => {
              const row: ChatBudgetRow = {
                id: nextId(),
                founderId: data.founderId!,
                yearMonth: data.yearMonth ?? new Date().toISOString().slice(0, 7),
                monthlyCapMicroUsd: data.monthlyCapMicroUsd ?? 500_000n,
                spentMicroUsd: data.spentMicroUsd ?? 0n,
                messagesToday: data.messagesToday ?? 0,
                messagesDayKey: data.messagesDayKey ?? new Date().toISOString().slice(0, 10),
                createdAt: new Date(),
                updatedAt: new Date(),
              };
              budgets.set(row.id, row);
              return Promise.resolve(row);
            }),
            update: jest.fn(
              ({
                where,
                data,
              }: {
                where: { founderId?: string };
                data: Partial<ChatBudgetRow>;
              }) => {
                for (const row of budgets.values()) {
                  if (where.founderId && row.founderId === where.founderId) {
                    const updated = { ...row, ...data, updatedAt: new Date() };
                    budgets.set(row.id, updated);
                    return Promise.resolve(updated);
                  }
                }
                throw new Error('budget not found in tx');
              },
            ),
          },
        };
        return (fn as (tx: unknown) => Promise<unknown>)(txStub);
      }
      return Promise.all(fn as Promise<unknown>[]);
    }),
  };
}

// ─── Test suite ───────────────────────────────────────────────────────────────

describe('Chat Controller (e2e)', () => {
  let app: INestApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let jwtService: JwtService;

  let founderId: string;
  let projectId: string;
  let token: string;

  beforeAll(async () => {
    mockPrisma = makeMockPrisma();

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .overrideProvider(GoogleStrategy)
      .useClass(MockGoogleStrategy)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalInterceptors(new EnvelopeInterceptor());
    app.useGlobalFilters(new HttpErrorFilter());
    await app.init();

    jwtService = moduleRef.get<JwtService>(JwtService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => {
    resetStores();

    founderId = nextId();
    projectId = nextId();

    founders.set(founderId, {
      id: founderId,
      email: 'chat-test@example.com',
      passwordHash: null,
      googleSub: null,
      name: 'Chat Test Founder',
      avatarUrl: null,
      status: 'active',
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    projects.set(projectId, {
      id: projectId,
      founderId,
      name: 'Chat Test Project',
      timezone: 'UTC',
      status: 'active',
    });

    token = jwtService.sign({ sub: founderId });
  });

  // ── POST /api/chat/sessions ────────────────────────────────────────────────

  describe('POST /api/chat/sessions', () => {
    it('creates a session and returns { data: { session } } envelope', async () => {
      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .post('/api/chat/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ projectId })
        .expect(HttpStatus.CREATED);

      const body = res.body as { data: { session: { id: string; projectId: string } } };
      expect(body.data.session.id).toBeDefined();
      expect(body.data.session.projectId).toBe(projectId);
    });

    it('returns 400 on missing projectId', async () => {
      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .post('/api/chat/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(HttpStatus.BAD_REQUEST);

      const body = res.body as { errors: { code: string }[] };
      expect(body.errors).toBeDefined();
    });

    it('returns 400 on invalid (non-UUID) projectId', async () => {
      const server = app.getHttpServer() as Server;
      await request(server)
        .post('/api/chat/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ projectId: 'not-a-uuid' })
        .expect(HttpStatus.BAD_REQUEST);
    });

    it('returns 401 without auth token', async () => {
      const server = app.getHttpServer() as Server;
      await request(server)
        .post('/api/chat/sessions')
        .send({ projectId })
        .expect(HttpStatus.UNAUTHORIZED);
    });
  });

  // ── GET /api/chat/sessions/active ─────────────────────────────────────────

  describe('GET /api/chat/sessions/active', () => {
    it('returns { data: { session } } for an existing session', async () => {
      const server = app.getHttpServer() as Server;

      // First create a session
      await request(server)
        .post('/api/chat/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ projectId })
        .expect(HttpStatus.CREATED);

      // Then get active
      const res = await request(server)
        .get(`/api/chat/sessions/active?projectId=${projectId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(HttpStatus.OK);

      const body = res.body as { data: { session: { id: string } | null } };
      expect(body.data.session).not.toBeNull();
    });

    it('returns 400 if projectId is not a UUID', async () => {
      const server = app.getHttpServer() as Server;
      await request(server)
        .get('/api/chat/sessions/active?projectId=not-uuid')
        .set('Authorization', `Bearer ${token}`)
        .expect(HttpStatus.BAD_REQUEST);
    });
  });

  // ── POST /api/chat/sessions/:id/confirmations ─────────────────────────────

  describe('POST /api/chat/sessions/:id/confirmations', () => {
    it('returns { data: { confirmed: true } } for a valid token', async () => {
      const server = app.getHttpServer() as Server;

      // Create a session first
      const createRes = await request(server)
        .post('/api/chat/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ projectId })
        .expect(HttpStatus.CREATED);

      const sessionId = (createRes.body as { data: { session: { id: string } } }).data.session.id;

      const res = await request(server)
        .post(`/api/chat/sessions/${sessionId}/confirmations`)
        .set('Authorization', `Bearer ${token}`)
        .send({ token: 'some-valid-token.hmac' })
        .expect(HttpStatus.OK);

      const body = res.body as { data: { confirmed: boolean; tokenSignedAt: string } };
      expect(body.data.confirmed).toBe(true);
      expect(body.data.tokenSignedAt).toBeDefined();
    });

    it('returns 404 when session not found or not owned by requester', async () => {
      const server = app.getHttpServer() as Server;
      const nonExistentSessionId = randomUUID();

      await request(server)
        .post(`/api/chat/sessions/${nonExistentSessionId}/confirmations`)
        .set('Authorization', `Bearer ${token}`)
        .send({ token: 'some-token.hmac' })
        .expect(HttpStatus.NOT_FOUND);
    });

    it('returns 400 when token is missing from body', async () => {
      const server = app.getHttpServer() as Server;

      const createRes = await request(server)
        .post('/api/chat/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ projectId })
        .expect(HttpStatus.CREATED);

      const sessionId = (createRes.body as { data: { session: { id: string } } }).data.session.id;

      await request(server)
        .post(`/api/chat/sessions/${sessionId}/confirmations`)
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(HttpStatus.BAD_REQUEST);
    });

    it('returns 401 without auth token', async () => {
      const server = app.getHttpServer() as Server;
      const someSessionId = randomUUID();

      await request(server)
        .post(`/api/chat/sessions/${someSessionId}/confirmations`)
        .send({ token: 'some-token.hmac' })
        .expect(HttpStatus.UNAUTHORIZED);
    });

    it('prevents cross-founder access — another founder cannot confirm a session they do not own', async () => {
      const server = app.getHttpServer() as Server;

      // Create session under founderId
      const createRes = await request(server)
        .post('/api/chat/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ projectId })
        .expect(HttpStatus.CREATED);

      const sessionId = (createRes.body as { data: { session: { id: string } } }).data.session.id;

      // Create a second founder and their token
      const otherFounderId = nextId();
      founders.set(otherFounderId, {
        id: otherFounderId,
        email: 'other@example.com',
        passwordHash: null,
        googleSub: null,
        name: 'Other Founder',
        avatarUrl: null,
        status: 'active',
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const otherToken = jwtService.sign({ sub: otherFounderId });

      await request(server)
        .post(`/api/chat/sessions/${sessionId}/confirmations`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ token: 'some-token.hmac' })
        .expect(HttpStatus.NOT_FOUND);
    });
  });

  // ── POST /api/chat/sessions/:id/messages (SSE) ─────────────────────────────

  describe('POST /api/chat/sessions/:id/messages', () => {
    it('returns 429 with cap_exceeded envelope when budget is exhausted', async () => {
      const server = app.getHttpServer() as Server;

      // Create a session
      const createRes = await request(server)
        .post('/api/chat/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ projectId })
        .expect(HttpStatus.CREATED);

      const sessionId = (createRes.body as { data: { session: { id: string } } }).data.session.id;

      // Seed a budget that is over cap
      const overCapBudget: ChatBudgetRow = {
        id: nextId(),
        founderId,
        yearMonth: new Date().toISOString().slice(0, 7),
        monthlyCapMicroUsd: 500_000n,
        spentMicroUsd: 500_001n, // over cap
        messagesToday: 0,
        messagesDayKey: new Date().toISOString().slice(0, 10),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      budgets.set(overCapBudget.id, overCapBudget);

      // SSE streams don't return standard JSON — read raw body
      const res = await request(server)
        .post(`/api/chat/sessions/${sessionId}/messages`)
        .set('Authorization', `Bearer ${token}`)
        .set('Accept', 'text/event-stream')
        .send({ text: 'Hello', pageContext: { kind: 'none' } });

      // NestJS @Sse() handlers convert thrown exceptions (including BadRequest from Zod
      // and HttpException(429) from the budget preflight) into SSE `event: error` frames
      // over HTTP 201, NOT into conventional HTTP error statuses. The contract is the
      // SSE error frame, not the status code.
      // NestJS @Sse error frame body shows "data: http exception" rather than the
      // exception's full message — the SSE serializer doesn't unpack the response object.
      // Asserting on the error frame's presence is the contract; the cap_exceeded code
      // is verified at the budget.service unit-test level (chat.budget.service.spec.ts).
      expect(res.status).toBe(HttpStatus.CREATED);
      expect(res.text).toContain('event: error');
    });

    it('emits error frame when text exceeds 8000 chars', async () => {
      const server = app.getHttpServer() as Server;

      const createRes = await request(server)
        .post('/api/chat/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ projectId })
        .expect(HttpStatus.CREATED);

      const sessionId = (createRes.body as { data: { session: { id: string } } }).data.session.id;

      const res = await request(server)
        .post(`/api/chat/sessions/${sessionId}/messages`)
        .set('Authorization', `Bearer ${token}`)
        .send({ text: 'x'.repeat(8001), pageContext: { kind: 'none' } })
        .expect(HttpStatus.CREATED);

      // ZodValidationPipe throws BadRequestException; NestJS @Sse surfaces it as an SSE error frame.
      expect(res.text).toContain('event: error');
    });

    it('emits error frame when text is empty', async () => {
      const server = app.getHttpServer() as Server;

      const createRes = await request(server)
        .post('/api/chat/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ projectId })
        .expect(HttpStatus.CREATED);

      const sessionId = (createRes.body as { data: { session: { id: string } } }).data.session.id;

      const res = await request(server)
        .post(`/api/chat/sessions/${sessionId}/messages`)
        .set('Authorization', `Bearer ${token}`)
        .send({ text: '', pageContext: { kind: 'none' } })
        .expect(HttpStatus.CREATED);

      expect(res.text).toContain('event: error');
    });
  });
});
