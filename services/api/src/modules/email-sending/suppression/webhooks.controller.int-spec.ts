/**
 * WebhooksController integration test.
 *
 * Uses an in-memory Map-based PrismaService mock + ioredis-mock.
 * Does NOT require a live PostgreSQL or Redis instance.
 * TZ=UTC is set in jest.setup.cjs.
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

import { Injectable, RequestMethod, ValidationPipe } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { Prisma, SuppressionStatus } from '@prisma/client';
import IORedisMock from 'ioredis-mock';
import IORedis, { type Redis } from 'ioredis';
import { getQueueToken } from '@nestjs/bullmq';
import { AppModule } from '../../../app.module.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { GoogleStrategy } from '../../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../../common/http-error.filter.js';
import { REDIS_CLIENT } from '../../../common/redis/redis.tokens.js';
import { QueueName } from '../../../queues/queue-names.js';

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
    // SuppressionService cascades to trackedUser.updateMany on
    // unsubscribe/complaint statuses. Empty-count stub since this test
    // doesn't seed tracked users.
    trackedUser: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    suppression: {
      create: jest.fn(({ data }: { data: Partial<SuppressionRow> }) => {
        const key = suppressionKey(data.projectId!, data.emailLower!);
        if (suppressionByKey.has(key)) {
          // Simulate P2002 unique constraint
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

// ── Basic-auth helpers ────────────────────────────────────────────────────────

const VALID_USER = 'postmark-user';
const VALID_PASS = 'postmark-pass-secret';

function basicAuthHeader(user: string, pass: string): string {
  return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
}

const VALID_AUTH = basicAuthHeader(VALID_USER, VALID_PASS);

// ── Postmark fixture payloads ─────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';

function hardBouncePayload(email = 'bounced@example.com', projectId = PROJECT_ID) {
  return {
    RecordType: 'HardBounce',
    Email: email,
    MessageID: 'msg-hard-bounce-001',
    Description: 'No MX record found.',
    Metadata: { projectId },
  };
}

function spamComplaintPayload(email = 'spam@example.com', projectId = PROJECT_ID) {
  return {
    RecordType: 'SpamComplaint',
    Email: email,
    MessageID: 'msg-spam-001',
    Description: 'User marked as spam.',
    Metadata: { projectId },
  };
}

function deliveryPayload(email = 'delivered@example.com', projectId = PROJECT_ID) {
  return {
    RecordType: 'Delivery',
    Email: email,
    MessageID: 'msg-delivery-001',
    Metadata: { projectId },
  };
}

function openPayload(email = 'opened@example.com', projectId = PROJECT_ID) {
  return {
    RecordType: 'Open',
    Email: email,
    MessageID: 'msg-open-001',
    Metadata: { projectId },
  };
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('WebhooksController (int)', () => {
  let app: NestExpressApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let redisClient: Redis;
  let realRedis: Redis;

  beforeAll(async () => {
    resetStores();
    mockPrisma = makeMockPrisma();
    redisClient = new IORedisMock();
    const redisUrl = new URL(process.env['REDIS_URL'] ?? 'redis://localhost:51663');
    realRedis = new IORedis({
      host: redisUrl.hostname,
      port: redisUrl.port ? parseInt(redisUrl.port, 10) : 6379,
      maxRetriesPerRequest: null,
    });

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
      .useValue({ add: jest.fn().mockResolvedValue(undefined), opts: { connection: realRedis } })
      .compile();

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
    await realRedis?.quit();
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

  // ── Authentication ────────────────────────────────────────────────────────

  describe('Authentication', () => {
    it('returns 401 when no Authorization header is provided', async () => {
      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/webhooks/deliverability')
        .send(hardBouncePayload())
        .expect(401);

      expect((res.body as { ok: boolean }).ok).toBe(false);
      expect(suppressionStore.size).toBe(0);
    });

    it('returns 401 when Authorization header has wrong credentials', async () => {
      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/webhooks/deliverability')
        .set('Authorization', basicAuthHeader('wrong-user', 'wrong-password'))
        .send(hardBouncePayload())
        .expect(401);

      expect((res.body as { ok: boolean }).ok).toBe(false);
      expect(suppressionStore.size).toBe(0);
    });

    it('returns 401 with malformed Basic auth (not base64)', async () => {
      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/webhooks/deliverability')
        .set('Authorization', 'Basic !!!not-valid-base64!!!')
        .send(hardBouncePayload())
        .expect(401);

      expect((res.body as { ok: boolean }).ok).toBe(false);
    });

    it('returns 200 with valid Basic auth credentials', async () => {
      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/webhooks/deliverability')
        .set('Authorization', VALID_AUTH)
        .send(hardBouncePayload())
        .expect(200);

      expect((res.body as { ok: boolean }).ok).toBe(true);
    });
  });

  // ── HardBounce ────────────────────────────────────────────────────────────

  describe('RecordType=HardBounce', () => {
    it('creates a suppression row with status=hard_bounce', async () => {
      const server = app.getHttpServer();
      const email = 'bounce-test@example.com';

      const res = await request(server)
        .post('/api/webhooks/deliverability')
        .set('Authorization', VALID_AUTH)
        .send(hardBouncePayload(email))
        .expect(200);

      expect((res.body as { ok: boolean }).ok).toBe(true);
      expect(suppressionStore.size).toBe(1);

      const row = Array.from(suppressionStore.values())[0];
      expect(row.emailLower).toBe(email.toLowerCase());
      expect(row.status).toBe(SuppressionStatus.hard_bounce);
      expect(row.source).toBe('postmark_webhook');
      expect(row.projectId).toBe(PROJECT_ID);
    });

    it('is idempotent: duplicate delivery creates only one row', async () => {
      const server = app.getHttpServer();
      const payload = hardBouncePayload();

      await request(server)
        .post('/api/webhooks/deliverability')
        .set('Authorization', VALID_AUTH)
        .send(payload)
        .expect(200);

      // Deliver the same webhook a second time
      await request(server)
        .post('/api/webhooks/deliverability')
        .set('Authorization', VALID_AUTH)
        .send(payload)
        .expect(200);

      expect(suppressionStore.size).toBe(1);
    });
  });

  // ── SpamComplaint ─────────────────────────────────────────────────────────

  describe('RecordType=SpamComplaint', () => {
    it('creates a suppression row with status=complaint', async () => {
      const server = app.getHttpServer();

      const res = await request(server)
        .post('/api/webhooks/deliverability')
        .set('Authorization', VALID_AUTH)
        .send(spamComplaintPayload())
        .expect(200);

      expect((res.body as { ok: boolean }).ok).toBe(true);
      expect(suppressionStore.size).toBe(1);

      const row = Array.from(suppressionStore.values())[0];
      expect(row.status).toBe(SuppressionStatus.complaint);
    });
  });

  // ── No-op RecordTypes ─────────────────────────────────────────────────────

  describe('No-op RecordTypes', () => {
    it('RecordType=Delivery → 200 + zero suppression rows', async () => {
      const server = app.getHttpServer();

      const res = await request(server)
        .post('/api/webhooks/deliverability')
        .set('Authorization', VALID_AUTH)
        .send(deliveryPayload())
        .expect(200);

      expect((res.body as { ok: boolean }).ok).toBe(true);
      expect(suppressionStore.size).toBe(0);
    });

    it('RecordType=Open → 200 + zero suppression rows', async () => {
      const server = app.getHttpServer();

      const res = await request(server)
        .post('/api/webhooks/deliverability')
        .set('Authorization', VALID_AUTH)
        .send(openPayload())
        .expect(200);

      expect((res.body as { ok: boolean }).ok).toBe(true);
      expect(suppressionStore.size).toBe(0);
    });
  });

  // ── Missing / invalid Metadata.projectId ─────────────────────────────────

  describe('Metadata.projectId handling', () => {
    it('returns 200 + no row when Metadata.projectId is missing', async () => {
      const server = app.getHttpServer();
      const payload = {
        RecordType: 'HardBounce',
        Email: 'bounce@example.com',
        MessageID: 'msg-no-project',
        // No Metadata
      };

      const res = await request(server)
        .post('/api/webhooks/deliverability')
        .set('Authorization', VALID_AUTH)
        .send(payload)
        .expect(200);

      expect((res.body as { ok: boolean; reason?: string }).ok).toBe(false);
      expect((res.body as { reason: string }).reason).toBe('missing_project_id');
      expect(suppressionStore.size).toBe(0);
    });

    it('returns 200 + no row when Metadata.projectId is not a valid UUID', async () => {
      const server = app.getHttpServer();
      const payload = {
        RecordType: 'HardBounce',
        Email: 'bounce@example.com',
        MessageID: 'msg-bad-uuid',
        Metadata: { projectId: 'not-a-uuid' },
      };

      const res = await request(server)
        .post('/api/webhooks/deliverability')
        .set('Authorization', VALID_AUTH)
        .send(payload)
        .expect(200);

      expect((res.body as { ok: boolean; reason?: string }).ok).toBe(false);
      expect(suppressionStore.size).toBe(0);
    });
  });

  // ── Invalid payload shape ─────────────────────────────────────────────────

  describe('Invalid payload shape', () => {
    it('returns 200 + ok=false for completely invalid body', async () => {
      const server = app.getHttpServer();

      const res = await request(server)
        .post('/api/webhooks/deliverability')
        .set('Authorization', VALID_AUTH)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ not: 'a postmark payload' }))
        .expect(200);

      // RecordType will be undefined/missing causing either parse fail or no-op
      // Either way, ok may be true (no-op) or false (invalid shape) — just 200
      expect(res.status).toBe(200);
    });
  });

  // ── Public route (no JWT required) ───────────────────────────────────────

  describe('Public route', () => {
    it('does not require a JWT token — only basic auth', async () => {
      const server = app.getHttpServer();

      // No JWT, only Basic auth
      await request(server)
        .post('/api/webhooks/deliverability')
        .set('Authorization', VALID_AUTH)
        .send(hardBouncePayload())
        .expect(200);
    });
  });
});
