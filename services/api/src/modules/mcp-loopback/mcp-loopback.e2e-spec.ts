/**
 * McpLoopback E2E test suite.
 *
 * Spins up a NestJS test application with mocked Prisma + Redis + queues.
 * Verifies:
 *   - MCP key authentication (guard rejections and acceptance)
 *   - Tool invocation writes an agent_actions audit row
 *   - idempotencyKey passes through to the audit row
 *   - Resource read writes an agent_actions audit row
 *   - Cross-project URI returns 403
 *   - Unknown resource returns 404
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
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { ApiKeyStatus, ApiKeyType, ChatSurface } from '@prisma/client';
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
import { hashApiKey } from '../api-keys/crypto/api-key-hash.js';

// ── ID helpers ────────────────────────────────────────────────────────────────

let idCounter = 0;
function nextId() {
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ── Seed data ─────────────────────────────────────────────────────────────────

const PLAINTEXT_KEY = 'AF_MCP_testkey0000000000000000000000';
const KEY_HASH = hashApiKey(PLAINTEXT_KEY);
const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const FOUNDER_ID = '00000000-0000-4000-8000-000000000002';
const API_KEY_ID = '00000000-0000-4000-8000-000000000003';
const OTHER_PROJECT_ID = '99999999-0000-4000-8000-000000000001';

// ── In-memory store ───────────────────────────────────────────────────────────

let agentActionStore: {
  toolName: string;
  surface: string;
  status: string;
  projectId: string;
  founderId: string;
  apiKeyId: string;
  idempotencyKey: string | null;
  ipAddress: string | null;
  errorMessage: string | null;
}[] = [];

function resetStore() {
  agentActionStore = [];
  idCounter = 0;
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

  const mcpKey = {
    id: API_KEY_ID,
    projectId: PROJECT_ID,
    name: 'Test MCP Key',
    keyHash: KEY_HASH,
    last4: PLAINTEXT_KEY.slice(-4),
    status: ApiKeyStatus.active,
    keyType: ApiKeyType.mcp,
    scopes: ['drafts:read', 'users:read', 'metrics:read', 'kb:read'],
    lastUsedAt: null,
    createdAt: new Date(),
    revokedAt: null,
    project,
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
      findUnique: jest.fn().mockImplementation(({ where }: { where: { id: string } }) => {
        if (where.id === PROJECT_ID) return Promise.resolve(project);
        return Promise.resolve(null);
      }),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([project]),
      count: jest.fn().mockResolvedValue(1),
    },
    apiKey: {
      findUnique: jest
        .fn()
        .mockImplementation(
          ({ where, include }: { where: { keyHash: string }; include?: { project?: boolean } }) => {
            if (where.keyHash !== KEY_HASH) return Promise.resolve(null);
            if (include?.project) return Promise.resolve(mcpKey);
            return Promise.resolve({ ...mcpKey, project: undefined });
          },
        ),
      findMany: jest.fn().mockResolvedValue([mcpKey]),
      create: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    trackedUser: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([]),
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
    agentAction: {
      create: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => {
        agentActionStore.push({
          toolName: data['toolName'] as string,
          surface: data['surface'] as string,
          status: data['status'] as string,
          projectId: data['projectId'] as string,
          founderId: data['founderId'] as string,
          apiKeyId: data['apiKeyId'] as string,
          idempotencyKey: (data['idempotencyKey'] as string | null) ?? null,
          ipAddress: (data['ipAddress'] as string | null) ?? null,
          errorMessage: (data['errorMessage'] as string | null) ?? null,
        });
        return Promise.resolve({ id: nextId(), ...data });
      }),
    },
    // BullMQ / Prisma infrastructure methods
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

const mockQueueAdd = jest.fn().mockResolvedValue(undefined);
// `opts.connection` is required by @nestjs/bullmq's BullExplorer when wiring
// @Processor-decorated workers. Set lazily in beforeAll to a real Redis
// client at the project's port — ioredis-mock can't run BullMQ's Lua scripts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockQueue: { add: jest.Mock; opts: { connection: any } } = {
  add: mockQueueAdd,
  opts: { connection: undefined },
};

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('McpLoopback (e2e)', () => {
  let app: NestExpressApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let redisClient: Redis;
  let realRedis: Redis;

  function bearer(key = PLAINTEXT_KEY) {
    return `Bearer ${key}`;
  }

  beforeAll(async () => {
    resetStore();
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
    app.set('trust proxy', true);
    app.setGlobalPrefix('api');
    app.useGlobalInterceptors(new EnvelopeInterceptor());
    app.useGlobalFilters(new HttpErrorFilter());

    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
    await redisClient.quit();
    await realRedis?.quit();
  });

  beforeEach(() => {
    resetStore();
    jest.clearAllMocks();
    // Re-wire agentAction mock after clearAllMocks
    mockPrisma.agentAction.create.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) => {
        agentActionStore.push({
          toolName: data['toolName'] as string,
          surface: data['surface'] as string,
          status: data['status'] as string,
          projectId: data['projectId'] as string,
          founderId: data['founderId'] as string,
          apiKeyId: data['apiKeyId'] as string,
          idempotencyKey: (data['idempotencyKey'] as string | null) ?? null,
          ipAddress: (data['ipAddress'] as string | null) ?? null,
          errorMessage: (data['errorMessage'] as string | null) ?? null,
        });
        return Promise.resolve({ id: nextId(), ...data });
      },
    );
    // Re-wire emailSendLog mock (used by af_get_metrics and weekly metrics resource)
    mockPrisma.emailSendLog.groupBy.mockResolvedValue([]);
    mockPrisma.draft.count.mockResolvedValue(0);
    mockPrisma.reply.count.mockResolvedValue(0);
    mockPrisma.trackedUser.findMany.mockResolvedValue([]);
    mockPrisma.trackedUser.count.mockResolvedValue(0);
    mockPrisma.trackedUser.groupBy.mockResolvedValue([]);
    mockPrisma.project.findUnique.mockImplementation(({ where }: { where: { id: string } }) => {
      if (where.id === PROJECT_ID) {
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
    });
  });

  // ── Auth guard rejections ─────────────────────────────────────────────────

  it('returns 401 when Authorization header is missing', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/internal/mcp/tools/af_list_users')
      .send({ args: {} });

    expect(res.status).toBe(401);
    const missingBearerMatch: unknown = expect.arrayContaining([
      expect.objectContaining({ code: 'missing_bearer' }),
    ]);
    expect(res.body).toMatchObject({ errors: missingBearerMatch });
  });

  it('returns 401 when key has wrong prefix (not AF_MCP_)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/internal/mcp/tools/af_list_users')
      .set('Authorization', 'Bearer sk_wrongprefix')
      .send({ args: {} });

    expect(res.status).toBe(401);
    const wrongPrefixMatch: unknown = expect.arrayContaining([
      expect.objectContaining({ code: 'wrong_prefix' }),
    ]);
    expect(res.body).toMatchObject({ errors: wrongPrefixMatch });
  });

  it('returns 401 for invalid or revoked key', async () => {
    mockPrisma.apiKey.findUnique.mockResolvedValueOnce(null);

    const res = await request(app.getHttpServer())
      .post('/api/internal/mcp/tools/af_list_users')
      .set('Authorization', 'Bearer AF_MCP_' + 'X'.repeat(32))
      .send({ args: {} });

    expect(res.status).toBe(401);
    const invalidMatch: unknown = expect.arrayContaining([
      expect.objectContaining({ code: 'invalid_or_revoked' }),
    ]);
    expect(res.body).toMatchObject({ errors: invalidMatch });
  });

  // ── Tool dispatch ─────────────────────────────────────────────────────────

  it('invokes af_list_users and writes an agent_actions audit row', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/internal/mcp/tools/af_list_users')
      .set('Authorization', bearer())
      .send({ args: { limit: 5 } });

    expect(res.status).toBe(200);
    const anyObj: unknown = expect.any(Object);
    expect(res.body).toMatchObject({ data: { result: anyObj } });

    expect(agentActionStore).toHaveLength(1);
    expect(agentActionStore[0]).toMatchObject({
      toolName: 'af_list_users',
      surface: ChatSurface.mcp_stdio,
      status: 'executed',
      projectId: PROJECT_ID,
      founderId: FOUNDER_ID,
      apiKeyId: API_KEY_ID,
    });
  });

  it('passes idempotencyKey through to the audit row', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/internal/mcp/tools/af_get_metrics')
      .set('Authorization', bearer())
      .send({ args: { from: '2026-01-01', to: '2026-01-07' }, idempotencyKey: 'idem-e2e-123' });

    expect(res.status).toBe(200);

    expect(agentActionStore).toHaveLength(1);
    expect(agentActionStore[0]?.idempotencyKey).toBe('idem-e2e-123');
  });

  it('returns 404 for an unknown tool', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/internal/mcp/tools/af_nonexistent')
      .set('Authorization', bearer())
      .send({ args: {} });

    expect(res.status).toBe(404);
    const unknownToolMatch: unknown = expect.arrayContaining([
      expect.objectContaining({ code: 'unknown_tool' }),
    ]);
    expect(res.body).toMatchObject({ errors: unknownToolMatch });

    // Still writes a failed audit row
    expect(agentActionStore).toHaveLength(1);
    expect(agentActionStore[0]?.status).toBe('failed');
  });

  // ── Resource reads ────────────────────────────────────────────────────────

  it('reads af://projects resource and writes an agent_actions audit row', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/internal/mcp/resources/read')
      .set('Authorization', bearer())
      .send({ uri: 'af://projects' });

    expect(res.status).toBe(200);
    const anyStr: unknown = expect.any(String);
    const resourceDataMatch: unknown = expect.objectContaining({
      uri: 'af://projects',
      mimeType: 'application/json',
      text: anyStr,
    });
    expect(res.body).toMatchObject({ data: resourceDataMatch });

    expect(agentActionStore).toHaveLength(1);
    expect(agentActionStore[0]).toMatchObject({
      toolName: 'resource:af://projects',
      surface: ChatSurface.mcp_stdio,
      status: 'executed',
    });
  });

  it('returns 403 for cross-project URI in af://project/{id}', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/internal/mcp/resources/read')
      .set('Authorization', bearer())
      .send({ uri: `af://project/${OTHER_PROJECT_ID}` });

    expect(res.status).toBe(403);
    const forbiddenMatch: unknown = expect.arrayContaining([
      expect.objectContaining({ code: 'forbidden_uri_scope' }),
    ]);
    expect(res.body).toMatchObject({ errors: forbiddenMatch });

    // Still writes a failed audit row
    expect(agentActionStore).toHaveLength(1);
    expect(agentActionStore[0]?.status).toBe('failed');
  });

  it('returns 404 for an unrecognised af:// URI', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/internal/mcp/resources/read')
      .set('Authorization', bearer())
      .send({ uri: 'af://completely/unknown/path/here' });

    expect(res.status).toBe(404);
    const unknownResourceMatch: unknown = expect.arrayContaining([
      expect.objectContaining({ code: 'unknown_resource' }),
    ]);
    expect(res.body).toMatchObject({ errors: unknownResourceMatch });
  });

  it('returns 400 when uri does not start with af://', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/internal/mcp/resources/read')
      .set('Authorization', bearer())
      .send({ uri: 'https://example.com/project/123' });

    expect(res.status).toBe(400);
  });
});
