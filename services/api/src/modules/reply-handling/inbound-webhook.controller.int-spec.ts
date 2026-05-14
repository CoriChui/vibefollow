/**
 * InboundWebhookController integration test.
 *
 * Uses an in-memory Map-based PrismaService mock + ioredis-mock.
 * Does NOT require a live PostgreSQL or Redis instance.
 * TZ=UTC is set in jest.setup.cjs.
 *
 * Mocks EmailSendLogRepository.findByProviderMessageId to return a stub,
 * so we can test threading without a live DB.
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
process.env['POSTMARK_INBOUND_USER'] = 'inbound-user';
process.env['POSTMARK_INBOUND_PASS'] = 'inbound-pass-secret';

import { Injectable, RequestMethod, ValidationPipe } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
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
import { EmailSendLogRepository } from '../email-sending/hallucination-log/email-send-log.repository.js';

// ── ID helpers ────────────────────────────────────────────────────────────────

let idCounter = 0;
function nextId() {
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ── Reply store ───────────────────────────────────────────────────────────────

interface ReplyRow {
  id: string;
  projectId: string;
  trackedUserId: string;
  draftId: string | null;
  providerMessageId: string | null;
  inReplyTo: string | null;
  fromEmail: string;
  subject: string | null;
  bodyText: string;
  bodyHtml: string | null;
  headersRaw: unknown;
  state: string;
  receivedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

let replyStore: Map<string, ReplyRow>;

function resetStores() {
  replyStore = new Map();
  idCounter = 0;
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
    suppression: {
      create: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    reply: {
      create: jest.fn(({ data }: { data: Partial<ReplyRow> }) => {
        const row: ReplyRow = {
          id: nextId(),
          projectId: data.projectId!,
          trackedUserId: data.trackedUserId!,
          draftId: data.draftId ?? null,
          providerMessageId: data.providerMessageId ?? null,
          inReplyTo: data.inReplyTo ?? null,
          fromEmail: data.fromEmail!,
          subject: data.subject ?? null,
          bodyText: data.bodyText ?? '',
          bodyHtml: data.bodyHtml ?? null,
          headersRaw: data.headersRaw ?? {},
          state: data.state ?? 'received',
          receivedAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        replyStore.set(row.id, row);
        return Promise.resolve(row);
      }),
    },
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),
  };
}

// ── Stub EmailSendLog (for threading) ─────────────────────────────────────────

const STUB_PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const STUB_TRACKED_USER_ID = '00000000-0000-4000-8000-000000000002';
const STUB_DRAFT_ID = '00000000-0000-4000-8000-000000000003';
const STUB_PROVIDER_MSG_ID = 'postmark-outbound-msg-001';

function makeStubSendLog() {
  return {
    id: 'log-id-001',
    projectId: STUB_PROJECT_ID,
    draftId: STUB_DRAFT_ID,
    trackedUserId: STUB_TRACKED_USER_ID,
    toEmail: 'user@example.com',
    status: 'sent',
    prompt: {},
    retrievedChunks: [],
    llmReasoning: 'test reasoning',
    confidenceScore: 0.9,
    providerMessageId: STUB_PROVIDER_MSG_ID,
    sentAt: new Date(),
    createdAt: new Date(),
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

const VALID_USER = 'inbound-user';
const VALID_PASS = 'inbound-pass-secret';

function basicAuthHeader(user: string, pass: string): string {
  return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
}

const VALID_AUTH = basicAuthHeader(VALID_USER, VALID_PASS);

// ── Payload factory ───────────────────────────────────────────────────────────

function inboundPayload(providerMsgId = STUB_PROVIDER_MSG_ID) {
  return {
    MessageID: 'reply-msg-001',
    From: 'user@example.com',
    FromFull: { Email: 'user@example.com', Name: 'Test User' },
    Subject: 'Re: Welcome',
    TextBody: 'Thanks!',
    HtmlBody: '<p>Thanks!</p>',
    Headers: [
      { Name: 'In-Reply-To', Value: `<${providerMsgId}>` },
      { Name: 'References', Value: `<${providerMsgId}>` },
    ],
  };
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('InboundWebhookController (int)', () => {
  let app: NestExpressApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let redisClient: Redis;
  let realRedis: Redis;
  let mockEmailSendLogRepo: { findByProviderMessageId: jest.Mock };

  beforeAll(async () => {
    resetStores();
    mockPrisma = makeMockPrisma();
    redisClient = new IORedisMock();
    // Real Redis so BullExplorer-wired Workers don't hang/fail; the
    // ioredis-mock can't run BullMQ's Lua scripts.
    const redisUrl = new URL(process.env['REDIS_URL'] ?? 'redis://localhost:51663');
    realRedis = new IORedis({
      host: redisUrl.hostname,
      port: redisUrl.port ? parseInt(redisUrl.port, 10) : 6379,
      maxRetriesPerRequest: null,
    });
    mockEmailSendLogRepo = {
      findByProviderMessageId: jest.fn().mockResolvedValue(makeStubSendLog()),
    };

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
      .overrideProvider(EmailSendLogRepository)
      .useValue(mockEmailSendLogRepo)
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
    // Restore default mock implementations after store reset
    mockPrisma.reply.create.mockImplementation(({ data }: { data: Partial<ReplyRow> }) => {
      const row: ReplyRow = {
        id: nextId(),
        projectId: data.projectId!,
        trackedUserId: data.trackedUserId!,
        draftId: data.draftId ?? null,
        providerMessageId: data.providerMessageId ?? null,
        inReplyTo: data.inReplyTo ?? null,
        fromEmail: data.fromEmail!,
        subject: data.subject ?? null,
        bodyText: data.bodyText ?? '',
        bodyHtml: data.bodyHtml ?? null,
        headersRaw: data.headersRaw ?? {},
        state: data.state ?? 'received',
        receivedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      replyStore.set(row.id, row);
      return Promise.resolve(row);
    });
    mockEmailSendLogRepo.findByProviderMessageId.mockResolvedValue(makeStubSendLog());
  });

  // ── Authentication ────────────────────────────────────────────────────────

  describe('Authentication', () => {
    it('returns 401 when no Authorization header is provided', async () => {
      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/webhooks/inbound')
        .send(inboundPayload())
        .expect(401);

      expect((res.body as { ok: boolean }).ok).toBe(false);
      expect(replyStore.size).toBe(0);
    });

    it('returns 401 when Authorization header has wrong credentials', async () => {
      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/webhooks/inbound')
        .set('Authorization', basicAuthHeader('wrong-user', 'wrong-password'))
        .send(inboundPayload())
        .expect(401);

      expect((res.body as { ok: boolean }).ok).toBe(false);
      expect(replyStore.size).toBe(0);
    });
  });

  // ── Happy path ────────────────────────────────────────────────────────────

  describe('Happy path', () => {
    it('returns 200 and persists a Reply row on valid auth + matching In-Reply-To', async () => {
      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/webhooks/inbound')
        .set('Authorization', VALID_AUTH)
        .send(inboundPayload())
        .expect(200);

      const body = res.body as { ok: boolean; skipped: boolean; replyId: string };
      expect(body.ok).toBe(true);
      expect(body.skipped).toBe(false);
      expect(body.replyId).toBeDefined();
      expect(replyStore.size).toBe(1);

      const row = Array.from(replyStore.values())[0];
      expect(row.projectId).toBe(STUB_PROJECT_ID);
      expect(row.draftId).toBe(STUB_DRAFT_ID);
      expect(row.state).toBe('received');
    });

    it('threading: In-Reply-To matches the right Draft via EmailSendLogRepository', async () => {
      const server = app.getHttpServer();
      await request(server)
        .post('/api/webhooks/inbound')
        .set('Authorization', VALID_AUTH)
        .send(inboundPayload(STUB_PROVIDER_MSG_ID))
        .expect(200);

      expect(mockEmailSendLogRepo.findByProviderMessageId).toHaveBeenCalledWith(
        STUB_PROVIDER_MSG_ID,
      );
      const row = Array.from(replyStore.values())[0];
      expect(row.draftId).toBe(STUB_DRAFT_ID);
    });
  });

  // ── No-match payload ──────────────────────────────────────────────────────

  describe('No-match payload', () => {
    it('returns 200 + skipped=true when In-Reply-To does not match any EmailSendLog', async () => {
      mockEmailSendLogRepo.findByProviderMessageId.mockResolvedValue(null);

      const server = app.getHttpServer();
      const res = await request(server)
        .post('/api/webhooks/inbound')
        .set('Authorization', VALID_AUTH)
        .send(inboundPayload('unknown-msg-id'))
        .expect(200);

      const body = res.body as { ok: boolean; skipped: boolean; reason: string };
      expect(body.ok).toBe(true);
      expect(body.skipped).toBe(true);
      expect(body.reason).toBe('no_project_match');
      expect(replyStore.size).toBe(0);
    });
  });

  // ── Public route ──────────────────────────────────────────────────────────

  describe('Public route', () => {
    it('does not require a JWT token — only basic auth', async () => {
      const server = app.getHttpServer();
      // No JWT, only Basic auth
      await request(server)
        .post('/api/webhooks/inbound')
        .set('Authorization', VALID_AUTH)
        .send(inboundPayload())
        .expect(200);
    });
  });
});
