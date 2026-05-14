/**
 * Ingest v1 E2E test suite.
 * Uses an in-memory Map-based PrismaService mock + ioredis-mock for Redis.
 * TZ=UTC is set in jest.setup.cjs.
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

import { Injectable, ValidationPipe } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { ApiKeyStatus } from '@prisma/client';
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

// ── Response-shape types ──────────────────────────────────────────────────────

type ErrorBody = { errors: Array<{ code: string; message: string; field?: string }> };
type AcceptedBody = { data: { accepted: boolean } };

// ── Row types ─────────────────────────────────────────────────────────────────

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
  status: 'active' | 'paused_bounce' | 'paused_spam' | 'paused_manual';
  createdAt: Date;
  updatedAt: Date;
}

interface ApiKeyRow {
  id: string;
  projectId: string;
  name: string;
  keyType: 'ingest' | 'mcp';
  keyHash: string;
  last4: string;
  status: ApiKeyStatus;
  createdAt: Date;
  revokedAt: Date | null;
  project?: ProjectRow;
}

// ── ID helpers ────────────────────────────────────────────────────────────────

let idCounter = 0;
function nextId() {
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ── Stores ────────────────────────────────────────────────────────────────────

let founderStore: Map<string, FounderRow>;
let projectStore: Map<string, ProjectRow>;
let apiKeyStore: Map<string, ApiKeyRow>;
// Secondary index: keyHash → id (for fast lookups)
let apiKeyByHash: Map<string, string>;

function resetStores() {
  founderStore = new Map();
  projectStore = new Map();
  apiKeyStore = new Map();
  apiKeyByHash = new Map();
  idCounter = 0;
}

// ── Seed helpers ──────────────────────────────────────────────────────────────

function seedFounder(overrides: Partial<FounderRow> & { email: string }): FounderRow {
  const row: FounderRow = {
    id: overrides.id ?? nextId(),
    email: overrides.email,
    passwordHash: overrides.passwordHash ?? null,
    googleSub: overrides.googleSub ?? null,
    name: overrides.name ?? null,
    avatarUrl: overrides.avatarUrl ?? null,
    status: overrides.status ?? 'active',
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  founderStore.set(row.id, row);
  return row;
}

function seedProject(
  overrides: Partial<ProjectRow> & { founderId: string; name: string; timezone: string },
): ProjectRow {
  const row: ProjectRow = {
    id: overrides.id ?? nextId(),
    founderId: overrides.founderId,
    name: overrides.name,
    timezone: overrides.timezone,
    status: overrides.status ?? 'active',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  projectStore.set(row.id, row);
  return row;
}

function seedApiKey(overrides: {
  projectId: string;
  name: string;
  keyHash: string;
  last4: string;
  status?: ApiKeyStatus;
  keyType?: 'ingest' | 'mcp';
}): ApiKeyRow {
  const row: ApiKeyRow = {
    id: nextId(),
    projectId: overrides.projectId,
    name: overrides.name,
    keyType: overrides.keyType ?? 'ingest',
    keyHash: overrides.keyHash,
    last4: overrides.last4,
    status: overrides.status ?? ApiKeyStatus.active,
    createdAt: new Date(),
    revokedAt: null,
  };
  apiKeyStore.set(row.id, row);
  apiKeyByHash.set(row.keyHash, row.id);
  return row;
}

// ── In-memory operations ──────────────────────────────────────────────────────

function findFounder(where: {
  id?: string;
  email?: string;
  googleSub?: string;
}): Promise<FounderRow | null> {
  for (const row of founderStore.values()) {
    if (where.id && row.id === where.id) return Promise.resolve(row);
    if (where.email && row.email.toLowerCase() === where.email.toLowerCase())
      return Promise.resolve(row);
    if (where.googleSub !== undefined && row.googleSub === where.googleSub)
      return Promise.resolve(row);
  }
  return Promise.resolve(null);
}

function findFirstProject(opts: {
  where: { id: string; founderId: string };
}): Promise<ProjectRow | null> {
  return Promise.resolve(
    Array.from(projectStore.values()).find(
      (p) => p.id === opts.where.id && p.founderId === opts.where.founderId,
    ) ?? null,
  );
}

function findApiKeyByHash(keyHash: string): ApiKeyRow | null {
  const id = apiKeyByHash.get(keyHash);
  if (!id) return null;
  return apiKeyStore.get(id) ?? null;
}

// ── Mock Prisma factory ───────────────────────────────────────────────────────

function makeMockPrisma() {
  return {
    founder: {
      findUnique: jest.fn(
        ({ where }: { where: { id?: string; email?: string; googleSub?: string } }) =>
          findFounder(where),
      ),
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
        founderStore.set(row.id, row);
        return Promise.resolve(row);
      }),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) => {
        const existing = founderStore.get(where.id);
        if (!existing) throw new Error(`Founder ${where.id} not found`);
        const updated: FounderRow = { ...existing, ...data, updatedAt: new Date() };
        founderStore.set(where.id, updated);
        return Promise.resolve(updated);
      }),
    },
    project: {
      create: jest.fn(
        ({ data }: { data: { founderId: string; name: string; timezone: string } }) => {
          const row = seedProject(data);
          return Promise.resolve(row);
        },
      ),
      findMany: jest.fn(
        (opts: {
          where: { founderId: string };
          skip?: number;
          take?: number;
          orderBy?: { createdAt: 'asc' | 'desc' };
        }) => {
          const results = Array.from(projectStore.values()).filter(
            (p) => p.founderId === opts.where.founderId,
          );
          return Promise.resolve(results);
        },
      ),
      count: jest.fn((opts: { where: { founderId: string } }) =>
        Promise.resolve(
          Array.from(projectStore.values()).filter((p) => p.founderId === opts.where.founderId)
            .length,
        ),
      ),
      findFirst: jest.fn((opts: { where: { id: string; founderId: string } }) =>
        findFirstProject(opts),
      ),
    },
    apiKey: {
      create: jest.fn(
        ({
          data,
        }: {
          data: { projectId: string; name: string; keyHash: string; last4: string };
        }) => {
          const row = seedApiKey(data);
          return Promise.resolve(row);
        },
      ),
      findMany: jest.fn(
        (opts: {
          where: { projectId: string };
          orderBy?: { createdAt: 'asc' | 'desc' };
          select?: Record<string, boolean>;
        }) => {
          const results = Array.from(apiKeyStore.values()).filter(
            (k) => k.projectId === opts.where.projectId,
          );
          return Promise.resolve(results);
        },
      ),
      findUnique: jest.fn(
        ({ where, include }: { where: { keyHash: string }; include?: { project?: boolean } }) => {
          const row = findApiKeyByHash(where.keyHash);
          if (!row) return Promise.resolve(null);
          if (include?.project) {
            const project = projectStore.get(row.projectId);
            return Promise.resolve({ ...row, project: project ?? null });
          }
          return Promise.resolve(row);
        },
      ),
      updateMany: jest.fn(
        (opts: { where: { id: string; projectId: string }; data: Partial<ApiKeyRow> }) => {
          const row = apiKeyStore.get(opts.where.id);
          if (!row || row.projectId !== opts.where.projectId) {
            return Promise.resolve({ count: 0 });
          }
          const updated: ApiKeyRow = { ...row, ...opts.data };
          apiKeyStore.set(updated.id, updated);
          return Promise.resolve({ count: 1 });
        },
      ),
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

const mockQueueAdd = jest.fn().mockResolvedValue(undefined);
// `opts.connection` is required by @nestjs/bullmq's BullExplorer when wiring
// @Processor-decorated workers. Set lazily in beforeAll to the real Redis
// client (project port :51663) — ioredis-mock doesn't implement BullMQ's
// Lua scripts so workers built against it spin in an infinite mainLoop
// retry. Real Redis lets workers BLPOP-idle while the HTTP-layer tests run.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockQueue: { add: jest.Mock; opts: { connection: any } } = {
  add: mockQueueAdd,
  opts: { connection: undefined },
};

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('Ingest v1 (e2e)', () => {
  let app: NestExpressApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let redisClient: Redis;
  // Real Redis for the BullMQ Worker connection — see mockQueue comment.
  // Held separately from `redisClient` (ioredis-mock for the REDIS_CLIENT
  // override) so app code that injects REDIS_CLIENT stays on the mock.
  let realRedis: Redis;

  // Seed data
  const PLAINTEXT_KEY = 'sk_testkey0000000000000000000000000';
  const KEY_HASH = hashApiKey(PLAINTEXT_KEY);
  const KEY_LAST4 = PLAINTEXT_KEY.slice(-4);

  let seedProject_: ProjectRow;
  let seedApiKey_: ApiKeyRow;

  function bearerHeader(key = PLAINTEXT_KEY) {
    return `Bearer ${key}`;
  }

  beforeAll(async () => {
    resetStores();
    mockPrisma = makeMockPrisma();
    redisClient = new IORedisMock();
    // Parse REDIS_URL the same way the app does so the test uses the
    // project's actual port (51663) rather than the default 6379.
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
      .compile();

    app = moduleRef.createNestApplication();
    app.set('trust proxy', true);
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalInterceptors(new EnvelopeInterceptor());
    app.useGlobalFilters(new HttpErrorFilter());

    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    await redisClient.quit();
    await realRedis?.quit();
  });

  beforeEach(async () => {
    resetStores();
    jest.clearAllMocks();
    mockQueueAdd.mockResolvedValue(undefined);

    // Flush redis between tests
    await redisClient.flushall();

    // Re-wire mock implementations after store reset
    mockPrisma.founder.findUnique.mockImplementation(
      ({ where }: { where: { id?: string; email?: string; googleSub?: string } }) =>
        findFounder(where),
    );
    mockPrisma.founder.create.mockImplementation(({ data }: { data: Partial<FounderRow> }) => {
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
      founderStore.set(row.id, row);
      return Promise.resolve(row);
    });
    mockPrisma.founder.update.mockImplementation(
      ({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) => {
        const existing = founderStore.get(where.id);
        if (!existing) throw new Error(`Founder ${where.id} not found`);
        const updated: FounderRow = { ...existing, ...data, updatedAt: new Date() };
        founderStore.set(where.id, updated);
        return Promise.resolve(updated);
      },
    );
    mockPrisma.project.create.mockImplementation(
      ({ data }: { data: { founderId: string; name: string; timezone: string } }) =>
        Promise.resolve(seedProject(data)),
    );
    mockPrisma.project.findMany.mockImplementation((opts: { where: { founderId: string } }) =>
      Promise.resolve(
        Array.from(projectStore.values()).filter((p) => p.founderId === opts.where.founderId),
      ),
    );
    mockPrisma.project.count.mockImplementation((opts: { where: { founderId: string } }) =>
      Promise.resolve(
        Array.from(projectStore.values()).filter((p) => p.founderId === opts.where.founderId)
          .length,
      ),
    );
    mockPrisma.project.findFirst.mockImplementation(
      (opts: { where: { id: string; founderId: string } }) => findFirstProject(opts),
    );
    mockPrisma.apiKey.create.mockImplementation(
      ({ data }: { data: { projectId: string; name: string; keyHash: string; last4: string } }) =>
        Promise.resolve(seedApiKey(data)),
    );
    mockPrisma.apiKey.findMany.mockImplementation((opts: { where: { projectId: string } }) =>
      Promise.resolve(
        Array.from(apiKeyStore.values()).filter((k) => k.projectId === opts.where.projectId),
      ),
    );
    mockPrisma.apiKey.findUnique.mockImplementation(
      ({ where, include }: { where: { keyHash: string }; include?: { project?: boolean } }) => {
        const row = findApiKeyByHash(where.keyHash);
        if (!row) return Promise.resolve(null);
        if (include?.project) {
          const project = projectStore.get(row.projectId);
          return Promise.resolve({ ...row, project: project ?? null });
        }
        return Promise.resolve(row);
      },
    );
    mockPrisma.apiKey.updateMany.mockImplementation(
      (opts: { where: { id: string; projectId: string }; data: Partial<ApiKeyRow> }) => {
        const row = apiKeyStore.get(opts.where.id);
        if (!row || row.projectId !== opts.where.projectId) {
          return Promise.resolve({ count: 0 });
        }
        const updated: ApiKeyRow = { ...row, ...opts.data };
        apiKeyStore.set(updated.id, updated);
        return Promise.resolve({ count: 1 });
      },
    );

    // Seed an active project + active API key
    const founder = seedFounder({ email: 'founder@test.com' });
    seedProject_ = seedProject({ founderId: founder.id, name: 'Test Project', timezone: 'UTC' });
    seedApiKey_ = seedApiKey({
      projectId: seedProject_.id,
      name: 'Test Key',
      keyHash: KEY_HASH,
      last4: KEY_LAST4,
      status: ApiKeyStatus.active,
    });
  });

  // ── POST /api/v1/users ────────────────────────────────────────────────────────

  describe('POST /api/v1/users', () => {
    it('returns 401 without Authorization header', async () => {
      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/v1/users')
        .send({ external_user_id: 'user-1' })
        .expect(401);

      const body = res.body as ErrorBody;
      expect(body.errors[0].code).toBe('unauthorized');
    });

    it('returns 401 with malformed Bearer token (no sk_ prefix)', async () => {
      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/v1/users')
        .set('Authorization', 'Bearer xyz_notanactualkey')
        .send({ external_user_id: 'user-1' })
        .expect(401);

      const body = res.body as ErrorBody;
      expect(body.errors[0].code).toBe('unauthorized');
    });

    it('returns 401 with revoked API key', async () => {
      // Override the seeded key as revoked
      const revokedRow = { ...seedApiKey_, status: ApiKeyStatus.revoked };
      apiKeyStore.set(revokedRow.id, revokedRow);

      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/v1/users')
        .set('Authorization', bearerHeader())
        .send({ external_user_id: 'user-1' })
        .expect(401);

      const body = res.body as ErrorBody;
      expect(body.errors[0].code).toBe('unauthorized');
    });

    it('returns 403 with active key but paused project', async () => {
      // Set project status to paused
      const pausedProject = { ...seedProject_, status: 'paused_manual' as const };
      projectStore.set(pausedProject.id, pausedProject);

      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/v1/users')
        .set('Authorization', bearerHeader())
        .send({ external_user_id: 'user-1' })
        .expect(403);

      const body = res.body as ErrorBody;
      expect(body.errors[0].code).toBe('project_paused');
    });

    it('returns 202 with valid active key on active project', async () => {
      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/v1/users')
        .set('Authorization', bearerHeader())
        .send({ external_user_id: 'user-abc', email: 'user@example.com' })
        .expect(202);

      const body = res.body as AcceptedBody;
      expect(body.data.accepted).toBe(true);
      expect(mockQueueAdd).toHaveBeenCalledWith('user.upsert', {
        projectId: seedProject_.id,
        dto: { external_user_id: 'user-abc', email: 'user@example.com' },
      });
    });
  });

  // ── POST /api/v1/events ───────────────────────────────────────────────────────

  describe('POST /api/v1/events', () => {
    it('returns 202 and enqueues event', async () => {
      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/v1/events')
        .set('Authorization', bearerHeader())
        .send({
          external_user_id: 'user-1',
          name: 'page_viewed',
          timestamp: '2024-01-01T00:00:00+00:00',
        })
        .expect(202);

      const body = res.body as AcceptedBody;
      expect(body.data.accepted).toBe(true);
      expect(mockQueueAdd).toHaveBeenCalledTimes(1);
      const callArgs = mockQueueAdd.mock.calls[0] as [string, Record<string, unknown>];
      expect(callArgs[0]).toBe('event.create');
      expect(callArgs[1].projectId).toBe(seedProject_.id);
      expect(typeof callArgs[1].occurredAtIso).toBe('string');
    });

    it('deduplicates: second identical event returns 202 but queue.add NOT called again', async () => {
      const server = app.getHttpServer();
      const eventPayload = {
        external_user_id: 'user-1',
        name: 'page_viewed',
        timestamp: '2024-01-01T00:00:00+00:00',
      };

      // First call
      await request(server)
        .post('/api/v1/events')
        .set('Authorization', bearerHeader())
        .send(eventPayload)
        .expect(202);

      // Second call with the same payload
      await request(server)
        .post('/api/v1/events')
        .set('Authorization', bearerHeader())
        .send(eventPayload)
        .expect(202);

      // queue.add called only once (first call)
      expect(mockQueueAdd).toHaveBeenCalledTimes(1);
    });

    it('enqueues event with no body.timestamp (server-generated occurredAt)', async () => {
      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/v1/events')
        .set('Authorization', bearerHeader())
        .send({ external_user_id: 'user-2', name: 'signup' })
        .expect(202);

      const body = res.body as AcceptedBody;
      expect(body.data.accepted).toBe(true);
      expect(mockQueueAdd).toHaveBeenCalledTimes(1);
    });
  });

  // ── POST /api/v1/events/batch ─────────────────────────────────────────────────

  describe('POST /api/v1/events/batch', () => {
    it('returns 202 and enqueues 100 unique events', async () => {
      const events = Array.from({ length: 100 }, (_, i) => ({
        external_user_id: `user-${i}`,
        name: 'test_event',
        timestamp: `2024-01-01T00:00:${String(i % 60).padStart(2, '0')}+00:00`,
      }));

      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/v1/events/batch')
        .set('Authorization', bearerHeader())
        .send({ events })
        .expect(202);

      const body = res.body as AcceptedBody;
      expect(body.data.accepted).toBe(true);
      expect(mockQueueAdd).toHaveBeenCalledTimes(100);
    });

    it('returns 400 for batch with 101 events (Zod max 100)', async () => {
      const events = Array.from({ length: 101 }, (_, i) => ({
        external_user_id: `user-${i}`,
        name: 'test_event',
      }));

      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/v1/events/batch')
        .set('Authorization', bearerHeader())
        .send({ events })
        .expect(400);

      const body = res.body as ErrorBody;
      expect(body.errors[0].code).toBe('validation');
    });
  });

  // ── Rate limiter ──────────────────────────────────────────────────────────

  describe('Rate limiting', () => {
    it('returns 429 after exceeding 1000 req/min and sets rate limit headers', async () => {
      const server = app.getHttpServer();

      // Pre-seed the rate limit counter to 999 via Redis
      const minuteEpoch = Math.floor(Date.now() / 60000);
      const key = `ratelimit:project:${seedProject_.id}:minute:${minuteEpoch}`;
      await redisClient.set(key, '999', 'EX', 70);

      // 1000th request — should be allowed
      const res1000 = await request(server)
        .post('/api/v1/events')
        .set('Authorization', bearerHeader())
        .send({ external_user_id: 'user-rate', name: 'click' })
        .expect(202);

      expect(res1000.headers['x-ratelimit-limit']).toBe('1000');

      // 1001st request — should be rate limited
      const res1001 = await request(server)
        .post('/api/v1/events')
        .set('Authorization', bearerHeader())
        .send({ external_user_id: 'user-rate', name: 'click' })
        .expect(429);

      const body = res1001.body as ErrorBody;
      expect(body.errors[0].code).toBe('rate_limited');
      expect(res1001.headers['x-ratelimit-limit']).toBeDefined();
      expect(res1001.headers['x-ratelimit-remaining']).toBeDefined();
      expect(res1001.headers['x-ratelimit-reset']).toBeDefined();
    });
  });

  // ── Regression: existing /api routes still work ───────────────────────────

  describe('Regression: global /api prefix', () => {
    it('GET /api/health still returns 200', async () => {
      const server = app.getHttpServer();
      await request(server).get('/api/health').expect(200);
    });

    it('GET /api/api/v1/users returns 404 (confirms /v1 is NOT mounted under /api)', async () => {
      const server = app.getHttpServer();
      await request(server).get('/api/api/v1/users').expect(404);
    });
  });
});
