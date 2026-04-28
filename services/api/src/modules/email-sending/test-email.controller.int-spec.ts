/**
 * TestEmailController integration test.
 *
 * Uses an in-memory Map-based PrismaService mock + ioredis-mock.
 * Does NOT require a live PostgreSQL or Redis instance.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Tests:
 *  1. No JWT → 401
 *  2. Owner founder + project with SMTP creds → 200 + messageId
 *  3. Foreign founder → 404 (does not reveal project existence)
 *  4. Project has no smtpCredentialsEncrypted → 400
 *  5. Corrupt/invalid creds (decrypt fails) → 400 ok=false, NO EmailSendLog row created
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
process.env['REDIS_URL'] = 'redis://localhost:6379';
process.env['POSTMARK_WEBHOOK_USER'] = 'postmark-user';
process.env['POSTMARK_WEBHOOK_PASS'] = 'postmark-pass-secret';
process.env['UNSUBSCRIBE_HMAC_SECRET'] = 'test-hmac-secret-for-integration-tests-min32';
process.env['UNSUBSCRIBE_PUBLIC_URL_BASE'] = 'http://localhost:4730';
process.env['EMAIL_FROM_FALLBACK'] = 'fallback@example.com';

import { Injectable, RequestMethod, ValidationPipe } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import IORedisMock from 'ioredis-mock';
import type { Redis } from 'ioredis';
import { getQueueToken } from '@nestjs/bullmq';
import { AppModule } from '../../app.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GoogleStrategy } from '../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';
import { REDIS_CLIENT } from '../../common/redis/redis.tokens.js';
import { QueueName } from '../../queues/queue-names.js';
import { SmtpTransportBuilder } from './smtp-transport-builder.js';
import { EMAIL_SENDER } from './email-sender.port.js';

// ── ID helpers ─────────────────────────────────────────────────────────────

let idCounter = 0;
function nextId() {
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ── Test data ──────────────────────────────────────────────────────────────

const OWNER_FOUNDER_ID = '11111111-1111-4111-8111-111111111111';
const FOREIGN_FOUNDER_ID = '22222222-2222-4222-8222-222222222222';
const PROJECT_ID = '33333333-3333-4333-8333-333333333333';

// Fake AES-256-GCM encrypted bytes (valid shape but wrong key → decrypt fails).
const CORRUPT_CREDS = Buffer.alloc(29, 0xff); // 12 (IV) + 16 (authTag) + 1 (ciphertext) = valid length but tampered

// ── In-memory stores ───────────────────────────────────────────────────────

interface FounderRow {
  id: string;
  email: string;
  name: string | null;
  status: string;
  passwordHash: string | null;
  googleSub: string | null;
  avatarUrl: string | null;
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
  createdAt: Date;
  updatedAt: Date;
}

interface SettingRow {
  id: string;
  projectId: string;
  frequencyPreset: string;
  deadlineHours: number;
  quietHoursStart: number;
  quietHoursEnd: number;
  autoSendEnabled: boolean;
  fromAddress: string | null;
  replyTo: string | null;
  smtpCredentialsEncrypted: Buffer | null;
  createdAt: Date;
  updatedAt: Date;
}

let founderStore: Map<string, FounderRow>;
let projectStore: Map<string, ProjectRow>;
let settingStore: Map<string, SettingRow>; // keyed by projectId
let emailSendLogStore: Map<string, unknown>;

function resetStores() {
  founderStore = new Map();
  projectStore = new Map();
  settingStore = new Map();
  emailSendLogStore = new Map();
  idCounter = 0;
}

// ── Mock Prisma ────────────────────────────────────────────────────────────

function makeMockPrisma() {
  return {
    founder: {
      findUnique: jest.fn(({ where }: { where: { id?: string; email?: string } }) => {
        if (where.id) {
          return Promise.resolve(founderStore.get(where.id) ?? null);
        }
        if (where.email) {
          const found = Array.from(founderStore.values()).find((f) => f.email === where.email);
          return Promise.resolve(found ?? null);
        }
        return Promise.resolve(null);
      }),
    },
    project: {
      findFirst: jest.fn(({ where }: { where: { id: string; founderId: string } }) => {
        const proj = projectStore.get(where.id);
        if (!proj || proj.founderId !== where.founderId) {
          return Promise.resolve(null);
        }
        const setting = settingStore.get(proj.id) ?? null;
        return Promise.resolve({ ...proj, setting });
      }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    setting: {
      findUnique: jest.fn(({ where }: { where: { projectId: string } }) => {
        return Promise.resolve(settingStore.get(where.projectId) ?? null);
      }),
    },
    apiKey: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    suppression: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({}),
    },
    emailSendLog: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        const id = nextId();
        const row = { id, ...data };
        emailSendLogStore.set(id, row);
        return Promise.resolve(row);
      }),
      delete: jest.fn().mockResolvedValue(null),
    },
    draft: {
      findUnique: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
    },
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),
    $transaction: jest
      .fn()
      .mockImplementation((cb: (tx: ReturnType<typeof makeMockPrisma>) => Promise<unknown>) => {
        if (typeof cb === 'function') {
          return Promise.resolve(cb(makeMockPrisma()));
        }
        return Promise.resolve(cb);
      }),
  };
}

// ── Mock GoogleStrategy ────────────────────────────────────────────────────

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

// ── JWT helper ─────────────────────────────────────────────────────────────

function makeJwt(founderId: string): string {
  const jwt = new JwtService({
    secret: process.env['JWT_SECRET'],
  });
  return jwt.sign({ sub: founderId });
}

// ── Suite ──────────────────────────────────────────────────────────────────

describe('TestEmailController (int)', () => {
  let app: NestExpressApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let redisClient: Redis;
  let smtpBuilderMock: { build: jest.Mock };
  let senderMock: { send: jest.Mock };

  beforeAll(async () => {
    resetStores();
    mockPrisma = makeMockPrisma();
    redisClient = new IORedisMock();
    smtpBuilderMock = { build: jest.fn() };
    senderMock = { send: jest.fn().mockResolvedValue({ messageId: 'test-msg-id-001' }) };
    smtpBuilderMock.build.mockReturnValue(senderMock);

    // Seed founders
    founderStore.set(OWNER_FOUNDER_ID, {
      id: OWNER_FOUNDER_ID,
      email: 'owner@example.com',
      name: 'Owner',
      status: 'active',
      passwordHash: null,
      googleSub: null,
      avatarUrl: null,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    founderStore.set(FOREIGN_FOUNDER_ID, {
      id: FOREIGN_FOUNDER_ID,
      email: 'foreign@example.com',
      name: 'Foreign',
      status: 'active',
      passwordHash: null,
      googleSub: null,
      avatarUrl: null,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Seed project owned by OWNER_FOUNDER_ID
    projectStore.set(PROJECT_ID, {
      id: PROJECT_ID,
      founderId: OWNER_FOUNDER_ID,
      name: 'Test Project',
      timezone: 'UTC',
      status: 'active',
      createdAt: new Date(),
      updatedAt: new Date(),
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
      .useValue({ add: jest.fn().mockResolvedValue(undefined) })
      .overrideProvider(SmtpTransportBuilder)
      .useValue(smtpBuilderMock)
      .overrideProvider(EMAIL_SENDER)
      .useValue(senderMock)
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
    if (app) await app.close();
    await redisClient.quit();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    emailSendLogStore.clear();

    // Re-seed the smtp builder mock after clearAllMocks.
    smtpBuilderMock.build.mockReturnValue(senderMock);
    senderMock.send.mockResolvedValue({ messageId: 'test-msg-id-001' });
  });

  // ── 1. No JWT → 401 ──────────────────────────────────────────────────────

  it('returns 401 when no JWT is provided', async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/settings/test-email`)
      .expect(401);
  });

  // ── 2. Owner + SMTP creds → 200 + messageId ──────────────────────────────

  it('returns 200 + messageId when called by the project owner with SMTP creds configured', async () => {
    const validSmtpCreds = Buffer.alloc(100, 0x01); // placeholder encrypted bytes

    settingStore.set(PROJECT_ID, {
      id: nextId(),
      projectId: PROJECT_ID,
      frequencyPreset: 'balanced',
      deadlineHours: 3,
      quietHoursStart: 22,
      quietHoursEnd: 8,
      autoSendEnabled: true,
      fromAddress: 'from@myapp.com',
      replyTo: null,
      smtpCredentialsEncrypted: validSmtpCreds,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const token = makeJwt(OWNER_FOUNDER_ID);

    const res = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/settings/test-email`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const body = res.body as { ok: boolean; messageId?: string };
    expect(body.ok).toBe(true);
    expect(body.messageId).toBeDefined();

    // This is the test path — NEVER creates EmailSendLog rows.
    expect(emailSendLogStore.size).toBe(0);
  });

  // ── 3. Foreign founder → 404 ──────────────────────────────────────────────

  it('returns 404 when called by a founder who does not own the project', async () => {
    const token = makeJwt(FOREIGN_FOUNDER_ID);

    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/settings/test-email`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  // ── 4. No SMTP creds → 400 ───────────────────────────────────────────────

  it('returns 400 when the project has no SMTP credentials configured', async () => {
    settingStore.set(PROJECT_ID, {
      id: nextId(),
      projectId: PROJECT_ID,
      frequencyPreset: 'balanced',
      deadlineHours: 3,
      quietHoursStart: 22,
      quietHoursEnd: 8,
      autoSendEnabled: true,
      fromAddress: null,
      replyTo: null,
      smtpCredentialsEncrypted: null, // No SMTP creds
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const token = makeJwt(OWNER_FOUNDER_ID);

    const res = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/settings/test-email`)
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    const body = res.body as { errors: Array<{ code: string }> };
    expect(body.errors[0].code).toBe('smtp_not_configured');
  });

  // ── 5. Corrupt creds → ok=false, no EmailSendLog ──────────────────────────

  it('returns 200 ok=false and creates NO EmailSendLog when credentials fail to decrypt', async () => {
    settingStore.set(PROJECT_ID, {
      id: nextId(),
      projectId: PROJECT_ID,
      frequencyPreset: 'balanced',
      deadlineHours: 3,
      quietHoursStart: 22,
      quietHoursEnd: 8,
      autoSendEnabled: true,
      fromAddress: null,
      replyTo: null,
      smtpCredentialsEncrypted: CORRUPT_CREDS,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // SmtpTransportBuilder.build() will throw on bad creds.
    smtpBuilderMock.build.mockImplementation(() => {
      throw new Error('Authentication tag verification failed — ciphertext tampered');
    });

    const token = makeJwt(OWNER_FOUNDER_ID);

    const res = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/settings/test-email`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const body = res.body as { ok: boolean; error?: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBeDefined();

    // CRITICAL: no EmailSendLog row must have been created in this path.
    expect(emailSendLogStore.size).toBe(0);
  });
});
