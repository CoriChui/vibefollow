/**
 * UnsubscribeController integration test.
 *
 * Uses an in-memory Map-based PrismaService mock + ioredis-mock.
 * Does NOT require a live PostgreSQL or Redis instance.
 * TZ=UTC is set in jest.setup.cjs.
 *
 * The real UnsubscribeTokenService is used (not mocked) so that the full
 * sign → verify → suppress loop is exercised end-to-end.
 */

// Set env vars BEFORE NestJS module imports so ConfigModule validation passes.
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
process.env['POSTMARK_WEBHOOK_USER'] = 'postmark-user';
process.env['POSTMARK_WEBHOOK_PASS'] = 'postmark-pass-secret';
process.env['UNSUBSCRIBE_HMAC_SECRET'] = 'test-hmac-secret-for-integration-tests-min32';
process.env['UNSUBSCRIBE_PUBLIC_URL_BASE'] = 'http://localhost:4730';

import { Injectable, RequestMethod, ValidationPipe } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { Prisma, SuppressionStatus } from '@prisma/client';
import IORedisMock from 'ioredis-mock';
import type { Redis } from 'ioredis';
import { BullRegistrar, getQueueToken } from '@nestjs/bullmq';
import { AppModule } from '../../../app.module.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { GoogleStrategy } from '../../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../../common/http-error.filter.js';
import { REDIS_CLIENT } from '../../../common/redis/redis.tokens.js';
import { QueueName } from '../../../queues/queue-names.js';
import { UnsubscribeTokenService } from './unsubscribe-token.service.js';

// ── ID helpers ────────────────────────────────────────────────────────────────

let idCounter = 0;
function nextId() {
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ── Suppression store ─────────────────────────────────────────────────────────

interface SuppressionRow {
  id: string;
  projectId: string;
  emailLower: string;
  status: SuppressionStatus;
  source: string | null;
  reason: string | null;
  createdAt: Date;
}

let suppressionStore: Map<string, SuppressionRow>;
// Secondary index: `${projectId}:${emailLower}` → id
let suppressionByKey: Map<string, string>;

function resetStores() {
  suppressionStore = new Map();
  suppressionByKey = new Map();
  idCounter = 0;
}

function suppressionKey(projectId: string, emailLower: string) {
  return `${projectId}:${emailLower}`;
}

// ── Mock Prisma factory ───────────────────────────────────────────────────────

function makeMockPrisma() {
  return {
    founder: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue(null),
    },
    project: {
      create: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    apiKey: {
      create: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    // SuppressionService cascades to trackedUser.updateMany when a
    // suppression with status unsubscribe/complaint lands. The test
    // doesn't seed tracked users, so an empty-count stub is correct.
    trackedUser: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    suppression: {
      create: jest.fn(({ data }: { data: Partial<SuppressionRow> }) => {
        const key = suppressionKey(data.projectId!, data.emailLower!);
        if (suppressionByKey.has(key)) {
          throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
            code: 'P2002',
            clientVersion: '6.0.0',
          });
        }
        const row: SuppressionRow = {
          id: nextId(),
          projectId: data.projectId!,
          emailLower: data.emailLower!,
          status: data.status!,
          source: data.source ?? null,
          reason: data.reason ?? null,
          createdAt: new Date(),
        };
        suppressionStore.set(row.id, row);
        suppressionByKey.set(key, row.id);
        return Promise.resolve(row);
      }),
      findUnique: jest.fn(
        ({
          where,
        }: {
          where: { projectId_emailLower?: { projectId: string; emailLower: string } };
        }) => {
          if (where.projectId_emailLower) {
            const { projectId, emailLower } = where.projectId_emailLower;
            const id = suppressionByKey.get(suppressionKey(projectId, emailLower));
            return Promise.resolve(id ? (suppressionStore.get(id) ?? null) : null);
          }
          return Promise.resolve(null);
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

// ── Test claims ───────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const TEST_EMAIL = 'unsub@example.com';

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('UnsubscribeController (int)', () => {
  let app: NestExpressApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let redisClient: Redis;
  let tokenService: UnsubscribeTokenService;

  beforeAll(async () => {
    resetStores();
    mockPrisma = makeMockPrisma();
    redisClient = new IORedisMock();

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .overrideProvider(GoogleStrategy)
      .useClass(MockGoogleStrategy)
      .overrideProvider(REDIS_CLIENT)
      .useValue(redisClient)
      // Override BullRegistrar with a no-op to prevent BullMQ from trying to create
      // Worker instances during app.init() — workers require a real Redis connection
      // and BullMQ v5+ throws synchronously when no connection is provided.
      // Queue producers are overridden separately so BullQueue tokens resolve correctly.
      .overrideProvider(BullRegistrar)
      .useValue({ onModuleInit: jest.fn().mockResolvedValue(undefined) })
      .overrideProvider(getQueueToken(QueueName.Ingest))
      .useValue({ add: jest.fn().mockResolvedValue(undefined) })
      .overrideProvider(getQueueToken(QueueName.TriggerRules))
      .useValue({ add: jest.fn().mockResolvedValue(undefined) })
      .overrideProvider(getQueueToken(QueueName.DraftsDeadline))
      .useValue({ add: jest.fn().mockResolvedValue(undefined) })
      .overrideProvider(getQueueToken(QueueName.Lifecycle))
      .useValue({ add: jest.fn().mockResolvedValue(undefined) })
      .compile();

    // Resolve the real token service from the DI container (not a mock) so
    // we exercise the full sign → HTTP → verify → suppress loop.
    tokenService = moduleRef.get(UnsubscribeTokenService);

    app = moduleRef.createNestApplication();
    app.set('trust proxy', true);
    app.setGlobalPrefix('api', {
      exclude: [{ path: 'v1/(.*)', method: RequestMethod.ALL }],
    });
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
  });

  beforeEach(() => {
    resetStores();
    jest.clearAllMocks();

    // Re-bind mock implementations after store reset
    mockPrisma.suppression.create.mockImplementation(
      ({ data }: { data: Partial<SuppressionRow> }) => {
        const key = suppressionKey(data.projectId!, data.emailLower!);
        if (suppressionByKey.has(key)) {
          throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
            code: 'P2002',
            clientVersion: '6.0.0',
          });
        }
        const row: SuppressionRow = {
          id: nextId(),
          projectId: data.projectId!,
          emailLower: data.emailLower!,
          status: data.status!,
          source: data.source ?? null,
          reason: data.reason ?? null,
          createdAt: new Date(),
        };
        suppressionStore.set(row.id, row);
        suppressionByKey.set(key, row.id);
        return Promise.resolve(row);
      },
    );

    mockPrisma.suppression.findUnique.mockImplementation(
      ({
        where,
      }: {
        where: { projectId_emailLower?: { projectId: string; emailLower: string } };
      }) => {
        if (where.projectId_emailLower) {
          const { projectId, emailLower } = where.projectId_emailLower;
          const id = suppressionByKey.get(suppressionKey(projectId, emailLower));
          return Promise.resolve(id ? (suppressionStore.get(id) ?? null) : null);
        }
        return Promise.resolve(null);
      },
    );
  });

  // ── Public access (no JWT required) ──────────────────────────────────────

  describe('Public route — no JWT required', () => {
    it('POST /api/unsubscribe/:token succeeds without an Authorization header', async () => {
      const token = tokenService.sign({
        projectId: PROJECT_ID,
        email: TEST_EMAIL,
        iat: Date.now(),
      });

      const res = await request(app.getHttpServer())
        .post(`/api/unsubscribe/${token}`)
        // Deliberately NO Authorization header
        .expect(200);

      // Response is wrapped by EnvelopeInterceptor: { data: { ok, suppressed, email } }
      expect((res.body as { data: { ok: boolean } }).data.ok).toBe(true);
    });
  });

  // ── Happy path ────────────────────────────────────────────────────────────

  describe('Valid token', () => {
    it('returns 200 with ok=true, suppressed=true, and the email', async () => {
      const token = tokenService.sign({
        projectId: PROJECT_ID,
        email: TEST_EMAIL,
        iat: Date.now(),
      });

      const res = await request(app.getHttpServer()).post(`/api/unsubscribe/${token}`).expect(200);

      // Response is wrapped by EnvelopeInterceptor: { data: { ok, suppressed, email } }
      expect(res.body).toMatchObject({
        data: {
          ok: true,
          suppressed: true,
          email: TEST_EMAIL,
        },
      });
    });

    it('inserts a Suppression row with status=unsubscribe', async () => {
      const token = tokenService.sign({
        projectId: PROJECT_ID,
        email: TEST_EMAIL,
        iat: Date.now(),
      });

      await request(app.getHttpServer()).post(`/api/unsubscribe/${token}`).expect(200);

      expect(suppressionStore.size).toBe(1);

      const row = Array.from(suppressionStore.values())[0];
      expect(row.emailLower).toBe(TEST_EMAIL.toLowerCase());
      expect(row.status).toBe(SuppressionStatus.unsubscribe);
      expect(row.source).toBe('one_click');
      expect(row.projectId).toBe(PROJECT_ID);
    });

    it('accepts RFC 8058 form-urlencoded body (List-Unsubscribe=One-Click)', async () => {
      const token = tokenService.sign({
        projectId: PROJECT_ID,
        email: TEST_EMAIL,
        iat: Date.now(),
      });

      // RFC 8058 compliant POST body
      const res = await request(app.getHttpServer())
        .post(`/api/unsubscribe/${token}`)
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .send('List-Unsubscribe=One-Click')
        .expect(200);

      expect((res.body as { data: { ok: boolean } }).data.ok).toBe(true);
    });

    it('accepts POST with empty body (some senders omit form field)', async () => {
      const token = tokenService.sign({
        projectId: PROJECT_ID,
        email: TEST_EMAIL,
        iat: Date.now(),
      });

      const res = await request(app.getHttpServer()).post(`/api/unsubscribe/${token}`).expect(200);

      expect((res.body as { data: { ok: boolean } }).data.ok).toBe(true);
    });
  });

  // ── Idempotency ───────────────────────────────────────────────────────────

  describe('Idempotency', () => {
    it('second POST with same token returns 200 and still exactly one row', async () => {
      const token = tokenService.sign({
        projectId: PROJECT_ID,
        email: TEST_EMAIL,
        iat: Date.now(),
      });

      // First call
      await request(app.getHttpServer()).post(`/api/unsubscribe/${token}`).expect(200);

      // Second call with the same token
      await request(app.getHttpServer()).post(`/api/unsubscribe/${token}`).expect(200);

      // Still exactly one suppression row
      expect(suppressionStore.size).toBe(1);
    });
  });

  // ── Invalid / tampered tokens ─────────────────────────────────────────────

  describe('Invalid token', () => {
    it('POST /api/unsubscribe/garbage → 400 with error envelope', async () => {
      const res = await request(app.getHttpServer()).post('/api/unsubscribe/garbage').expect(400);

      const body = res.body as { errors: { code: string; message: string }[] };
      expect(body.errors).toBeDefined();
      expect(body.errors[0].code).toBe('unsubscribe_token_invalid');
      expect(suppressionStore.size).toBe(0);
    });

    it('POST with tampered payload segment → 400', async () => {
      const token = tokenService.sign({
        projectId: PROJECT_ID,
        email: TEST_EMAIL,
        iat: Date.now(),
      });

      const dotIdx = token.indexOf('.');
      const payloadPart = token.slice(0, dotIdx);
      const sigPart = token.slice(dotIdx + 1);

      // Flip one character in the payload
      const tampered =
        payloadPart.slice(0, 5) + (payloadPart[5] === 'A' ? 'B' : 'A') + payloadPart.slice(6);
      const tamperedToken = `${tampered}.${sigPart}`;

      const res = await request(app.getHttpServer())
        .post(`/api/unsubscribe/${tamperedToken}`)
        .expect(400);

      expect((res.body as { errors: { code: string }[] }).errors[0].code).toBe(
        'unsubscribe_token_invalid',
      );
    });

    it('POST with token signed by a different secret → 400', async () => {
      // Build a token using a different secret (bypassing DI).
      // Use a plain object cast — we only need the .get() method.
      const altSecret = 'different-hmac-secret-for-testing-1234';
      const mockAltConfig = {
        get: jest.fn((key: string) => {
          if (key === 'UNSUBSCRIBE_HMAC_SECRET') return altSecret;
          if (key === 'UNSUBSCRIBE_PUBLIC_URL_BASE') return 'http://localhost:4730';
          return undefined;
        }),
      } as unknown as import('@nestjs/config').ConfigService<
        import('@ai-revenue-manager/shared').Env,
        true
      >;

      const { UnsubscribeTokenService: TokenSvc } = await import('./unsubscribe-token.service.js');
      const altService = new TokenSvc(mockAltConfig);

      const wrongSecretToken = altService.sign({
        projectId: PROJECT_ID,
        email: TEST_EMAIL,
        iat: Date.now(),
      });

      const res = await request(app.getHttpServer())
        .post(`/api/unsubscribe/${wrongSecretToken}`)
        .expect(400);

      expect((res.body as { errors: { code: string }[] }).errors[0].code).toBe(
        'unsubscribe_token_invalid',
      );
      expect(suppressionStore.size).toBe(0);
    });
  });
});
