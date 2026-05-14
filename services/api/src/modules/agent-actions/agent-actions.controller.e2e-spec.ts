/**
 * AgentActions controller E2E test suite.
 *
 * Spins up a NestJS test application with mocked Prisma + Redis + queues.
 * Verifies:
 *   - GET /api/projects/:id/agent-actions requires JWT auth
 *   - Returns 200 with agent actions scoped to the project
 *   - surface filter is applied
 *   - Returns 404 when project does not belong to the JWT founder
 */

// Set env vars BEFORE NestJS module imports so ConfigModule.forRoot validation passes.
process.env['JWT_SECRET'] = 'a'.repeat(40);
process.env['DATABASE_URL'] = 'postgresql://x:x@localhost/x';
process.env['ANTHROPIC_API_KEY'] = 'sk-ant-test';
process.env['OPENAI_API_KEY'] = 'sk-openai-test';
process.env['ENCRYPTION_KEY'] = 'a'.repeat(64);
process.env['NODE_ENV'] = 'test';
process.env['GOOGLE_CLIENT_ID'] = 'test-client-id';
process.env['GOOGLE_CLIENT_SECRET'] = 'test-client-secret';
process.env['GOOGLE_CALLBACK_URL'] = 'http://localhost:4730/api/auth/google/callback';
process.env['REDIS_URL'] ??= 'redis://localhost:51663';

import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Server } from 'http';
import { JwtService } from '@nestjs/jwt';
import { AgentActionStatus, ChatSurface } from '@prisma/client';
import IORedisMock from 'ioredis-mock';
import IORedis, { type Redis } from 'ioredis';
import { getQueueToken } from '@nestjs/bullmq';
import { AppModule } from '../../app.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GoogleStrategy } from '../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';
import { REDIS_CLIENT } from '../../common/redis/redis.tokens.js';
import { QueueName } from '../../queues/queue-names.js';

// ── ID helpers ────────────────────────────────────────────────────────────────

let idCounter = 0;
function nextId() {
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const FOUNDER_ID = '00000000-0000-4000-8000-000000000002';
const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const OTHER_FOUNDER_ID = '00000000-0000-4000-8000-000000000099';
const API_KEY_ID = '00000000-0000-4000-8000-000000000003';
const ACTION_ID = '00000000-0000-4000-8000-000000000004';

// ── In-memory agent action store ──────────────────────────────────────────────

interface StoredAction {
  id: string;
  founderId: string;
  projectId: string;
  toolName: string;
  surface: ChatSurface;
  status: AgentActionStatus;
  apiKeyId: string | null;
  ipAddress: string | null;
  createdAt: Date;
  apiKey: { name: string } | null;
}

const agentActionsStore: StoredAction[] = [];

function makeActionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ACTION_ID,
    founderId: FOUNDER_ID,
    projectId: PROJECT_ID,
    toolName: 'list_users',
    surface: ChatSurface.mcp_stdio,
    status: AgentActionStatus.executed,
    apiKeyId: API_KEY_ID,
    ipAddress: '127.0.0.1',
    createdAt: new Date('2026-01-01T12:00:00Z'),
    apiKey: { name: 'Test MCP Key' },
    ...overrides,
  };
}

// ── Mock Prisma ───────────────────────────────────────────────────────────────

function makeMockPrisma() {
  const founder = {
    id: FOUNDER_ID,
    email: 'founder@example.com',
    passwordHash: null,
    googleSub: null,
    name: 'Founder',
    avatarUrl: null,
    status: 'active',
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const project = {
    id: PROJECT_ID,
    founderId: FOUNDER_ID,
    name: 'Test Project',
    timezone: 'UTC',
    status: 'active',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  return {
    founder: {
      findUnique: jest.fn().mockResolvedValue(founder),
      create: jest
        .fn()
        .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ ...founder, ...data, id: nextId() }),
        ),
      update: jest.fn().mockResolvedValue(founder),
    },
    project: {
      findFirst: jest
        .fn()
        .mockImplementation(({ where }: { where: { id: string; founderId: string } }) => {
          if (where.id === PROJECT_ID && where.founderId === FOUNDER_ID) {
            return Promise.resolve(project);
          }
          return Promise.resolve(null);
        }),
      findMany: jest.fn().mockResolvedValue([project]),
      count: jest.fn().mockResolvedValue(1),
      findUnique: jest.fn().mockImplementation(({ where }: { where: { id: string } }) => {
        if (where.id === PROJECT_ID) return Promise.resolve(project);
        return Promise.resolve(null);
      }),
    },
    apiKey: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    agentAction: {
      findMany: jest
        .fn()
        .mockImplementation(
          (opts: {
            where: { projectId: string; surface?: ChatSurface };
            orderBy: { createdAt: string };
            take: number;
            include: { apiKey: { select: { name: boolean } } };
          }) => {
            let results: StoredAction[] = agentActionsStore.filter(
              (a) => a.projectId === opts.where.projectId,
            );
            if (opts.where.surface) {
              results = results.filter((a) => a.surface === opts.where.surface);
            }
            results.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
            return Promise.resolve(results.slice(0, opts.take));
          },
        ),
      create: jest
        .fn()
        .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ id: nextId(), ...data }),
        ),
    },
    trackedUser: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    draft: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    emailSendLog: {
      groupBy: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    reply: {
      count: jest.fn().mockResolvedValue(0),
    },
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),
  };
}

// ── Mock GoogleStrategy ───────────────────────────────────────────────────────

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
    return { googleSub: 'gsub-test', email: 'g@x.com', name: 'G', avatarUrl: undefined };
  }

  authenticate(req: import('express').Request) {
    if (req.path.includes('callback')) {
      this.success({ googleSub: 'gsub-test', email: 'g@x.com', name: 'G', avatarUrl: undefined });
      return;
    }
    this.redirect('http://accounts.google.com/o/oauth2/auth?test=1');
  }
}

// ── Queue mock ────────────────────────────────────────────────────────────────

// `opts.connection` is required by @nestjs/bullmq's BullExplorer when wiring
// @Processor-decorated workers. Set lazily in beforeAll to a real Redis
// client (project port :51663) — ioredis-mock doesn't implement BullMQ's
// Lua scripts so workers built against it spin in an infinite mainLoop.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockQueue: { add: jest.Mock; opts: { connection: any } } = {
  add: jest.fn().mockResolvedValue(undefined),
  opts: { connection: undefined },
};

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('AgentActions (e2e)', () => {
  let app: INestApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let jwtService: JwtService;
  let redisClient: Redis;
  let realRedis: Redis;

  beforeAll(async () => {
    agentActionsStore.length = 0;
    idCounter = 0;
    mockPrisma = makeMockPrisma();
    redisClient = new IORedisMock();
    const redisUrl = new URL(process.env['REDIS_URL'] ?? 'redis://localhost:51663');
    realRedis = new IORedis({
      host: redisUrl.hostname,
      port: redisUrl.port ? parseInt(redisUrl.port, 10) : 6379,
      maxRetriesPerRequest: null,
    });
    mockQueue.opts.connection = realRedis;

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .overrideProvider(GoogleStrategy)
      .useClass(MockGoogleStrategy)
      .overrideProvider(REDIS_CLIENT)
      .useValue(redisClient)
      .overrideProvider(getQueueToken(QueueName.Ingest))
      .useValue(mockQueue)
      .overrideProvider(getQueueToken(QueueName.TriggerRules))
      .useValue(mockQueue)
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
    await redisClient.quit();
    await realRedis?.quit();
  });

  beforeEach(() => {
    agentActionsStore.length = 0;
    idCounter = 0;
    jest.clearAllMocks();

    // Re-wire findMany after clearAllMocks
    mockPrisma.agentAction.findMany.mockImplementation(
      (opts: {
        where: { projectId: string; surface?: ChatSurface };
        orderBy: { createdAt: string };
        take: number;
        include: { apiKey: { select: { name: boolean } } };
      }) => {
        let results: StoredAction[] = agentActionsStore.filter(
          (a) => a.projectId === opts.where.projectId,
        );
        if (opts.where.surface) {
          results = results.filter((a) => a.surface === opts.where.surface);
        }
        results.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return Promise.resolve(results.slice(0, opts.take));
      },
    );

    mockPrisma.project.findFirst.mockImplementation(
      ({ where }: { where: { id: string; founderId: string } }) => {
        if (where.id === PROJECT_ID && where.founderId === FOUNDER_ID) {
          return Promise.resolve({
            id: PROJECT_ID,
            founderId: FOUNDER_ID,
            name: 'Test Project',
            timezone: 'UTC',
            status: 'active',
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }
        return Promise.resolve(null);
      },
    );

    // Respect the requested id so the cross-founder isolation test (a JWT
    // signed for OTHER_FOUNDER_ID hitting PROJECT_ID owned by FOUNDER_ID)
    // doesn't silently resolve to FOUNDER and pass the ownership check.
    mockPrisma.founder.findUnique.mockImplementation(
      ({ where }: { where: { id?: string; email?: string } }) => {
        if (where.id === FOUNDER_ID || where.email === 'founder@example.com') {
          return Promise.resolve({
            id: FOUNDER_ID,
            email: 'founder@example.com',
            passwordHash: null,
            googleSub: null,
            name: 'Founder',
            avatarUrl: null,
            status: 'active',
            lastLoginAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }
        if (where.id === OTHER_FOUNDER_ID) {
          return Promise.resolve({
            id: OTHER_FOUNDER_ID,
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
        }
        return Promise.resolve(null);
      },
    );
  });

  function issueToken(founderId: string): string {
    return jwtService.sign({ sub: founderId });
  }

  // ── GET /api/projects/:projectId/agent-actions ────────────────────────────

  describe('GET /api/projects/:projectId/agent-actions', () => {
    it('returns 401 without JWT', async () => {
      const server = app.getHttpServer() as Server;

      await request(server).get(`/api/projects/${PROJECT_ID}/agent-actions`).expect(401);
    });

    it('returns 200 with empty actions list when no actions exist', async () => {
      const token = issueToken(FOUNDER_ID);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${PROJECT_ID}/agent-actions`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(res.body).toHaveProperty('data');
      expect((res.body as { data: { actions: unknown[] } }).data.actions).toEqual([]);
    });

    it('returns actions scoped to the project', async () => {
      agentActionsStore.push(makeActionRow());
      const token = issueToken(FOUNDER_ID);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${PROJECT_ID}/agent-actions`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as { data: { actions: { toolName: string; apiKeyName: string }[] } };
      expect(body.data.actions).toHaveLength(1);
      expect(body.data.actions[0]?.toolName).toBe('list_users');
      expect(body.data.actions[0]?.apiKeyName).toBe('Test MCP Key');
    });

    it('returns 404 when projectId belongs to another founder', async () => {
      // OTHER_FOUNDER_ID does not own PROJECT_ID
      const tokenOther = issueToken(OTHER_FOUNDER_ID);
      const server = app.getHttpServer() as Server;

      await request(server)
        .get(`/api/projects/${PROJECT_ID}/agent-actions`)
        .set('Authorization', `Bearer ${tokenOther}`)
        .expect(404);
    });

    it('filters by surface query param when provided', async () => {
      agentActionsStore.push(makeActionRow({ surface: ChatSurface.mcp_stdio }));
      agentActionsStore.push(
        makeActionRow({ id: nextId(), surface: ChatSurface.in_app_chat, toolName: 'chat_tool' }),
      );
      const token = issueToken(FOUNDER_ID);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${PROJECT_ID}/agent-actions?surface=mcp_stdio`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as { data: { actions: { toolName: string }[] } };
      expect(body.data.actions).toHaveLength(1);
      expect(body.data.actions[0]?.toolName).toBe('list_users');
    });
  });
});
