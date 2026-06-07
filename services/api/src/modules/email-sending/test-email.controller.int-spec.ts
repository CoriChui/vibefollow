/**
 * TestEmailController integration test.
 *
 * Uses an in-memory Map-based PrismaService mock + ioredis-mock.
 * Does NOT require a live PostgreSQL or Redis instance.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Tests:
 *  1. No JWT → 401
 *  2. Trial path (dkimVerified=false) → 200 + messageId, From = hello@<parent> (no plus-slug)
 *  3. Verified path (dkimVerified=true) → 200 + messageId, From uses founder domain
 *  4. No Domain row → trial-parent fallback (200) — reveal precedes domain setup
 *  5. Foreign founder → 404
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
process.env['EMAIL_FROM_FALLBACK'] = 'fallback@example.com';
process.env['EMAIL_TRIAL_PARENT_DOMAIN'] = 'send.vibefollow.com';

import { Injectable, RequestMethod, ValidationPipe } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { JwtService } from '@nestjs/jwt';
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
import { EMAIL_SENDER } from './email-sender.port.js';
import { DKIM_POLL_QUEUE_NAME } from '../email-domains/dkim-poll.constants.js';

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
const DOMAIN_ID = '44444444-4444-4444-8444-444444444444';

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

interface DomainRow {
  id: string;
  projectId: string;
  name: string;
  postmarkDomainId: string | null;
  dkimHost: string | null;
  dkimTextValue: string | null;
  returnPathCnameValue: string | null;
  dkimVerified: boolean;
  dkimVerifiedAt: Date | null;
  transientSendActive: boolean;
  postmarkSignatureId: string | null;
  signaturePendingDelete: boolean;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}

let founderStore: Map<string, FounderRow>;
let projectStore: Map<string, ProjectRow>;
let domainStore: Map<string, DomainRow>; // keyed by projectId
let senderCalls: Array<{ from: string; to: string }>;

function resetStores() {
  founderStore = new Map();
  projectStore = new Map();
  domainStore = new Map();
  senderCalls = [];
  idCounter = 0;
}

// ── Mock Prisma ────────────────────────────────────────────────────────────

function makeMockPrisma() {
  return {
    founder: {
      findUnique: jest.fn(({ where }: { where: { id?: string; email?: string } }) => {
        if (where.id) return Promise.resolve(founderStore.get(where.id) ?? null);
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
        if (!proj || proj.founderId !== where.founderId) return Promise.resolve(null);
        return Promise.resolve({ ...proj });
      }),
      findUnique: jest.fn(({ where }: { where: { id?: string } }) => {
        if (where.id) return Promise.resolve(projectStore.get(where.id) ?? null);
        return Promise.resolve(null);
      }),
      findUniqueOrThrow: jest.fn(({ where }: { where: { id?: string } }) => {
        const proj = where.id ? projectStore.get(where.id) : undefined;
        if (!proj) throw new Error('Project not found');
        return Promise.resolve(proj);
      }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    domain: {
      findUnique: jest.fn(({ where }: { where: { projectId?: string; id?: string } }) => {
        if (where.projectId) return Promise.resolve(domainStore.get(where.projectId) ?? null);
        if (where.id) {
          const found = Array.from(domainStore.values()).find((d) => d.id === where.id);
          return Promise.resolve(found ?? null);
        }
        return Promise.resolve(null);
      }),
    },
    // TestEmailService reads Setting.fromLocalPart for the from-address.
    setting: {
      findUnique: jest.fn().mockResolvedValue({ fromLocalPart: 'hello' }),
    },
    apiKey: { findUnique: jest.fn().mockResolvedValue(null) },
    suppression: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({}),
    },
    emailSendLog: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: nextId() }),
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
        if (typeof cb === 'function') return Promise.resolve(cb(makeMockPrisma()));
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
  const jwt = new JwtService({ secret: process.env['JWT_SECRET'] });
  return jwt.sign({ sub: founderId });
}

// ── Suite ──────────────────────────────────────────────────────────────────

describe('TestEmailController (int)', () => {
  let app: NestExpressApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let redisClient: Redis;
  let realRedis: Redis;
  let senderMock: { send: jest.Mock };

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
    senderMock = {
      send: jest.fn().mockImplementation((msg: { from: string; to: string }) => {
        senderCalls.push({ from: msg.from, to: msg.to });
        return Promise.resolve({ messageId: 'test-msg-id-001' });
      }),
    };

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
      .useValue({ add: jest.fn().mockResolvedValue(undefined), opts: { connection: realRedis } })
      .overrideProvider(getQueueToken(DKIM_POLL_QUEUE_NAME))
      .useValue({ add: jest.fn().mockResolvedValue(undefined), opts: { connection: realRedis } })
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
    await realRedis?.quit();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    senderCalls.length = 0;

    // Re-wire the sender mock after clearAllMocks.
    senderMock.send.mockImplementation((msg: { from: string; to: string }) => {
      senderCalls.push({ from: msg.from, to: msg.to });
      return Promise.resolve({ messageId: 'test-msg-id-001' });
    });

    // Restore prisma mock impls (clearAllMocks wipes them).
    mockPrisma.founder.findUnique.mockImplementation(
      ({ where }: { where: { id?: string; email?: string } }) => {
        if (where.id) return Promise.resolve(founderStore.get(where.id) ?? null);
        if (where.email) {
          const found = Array.from(founderStore.values()).find((f) => f.email === where.email);
          return Promise.resolve(found ?? null);
        }
        return Promise.resolve(null);
      },
    );
    mockPrisma.project.findFirst.mockImplementation(
      ({ where }: { where: { id: string; founderId: string } }) => {
        const proj = projectStore.get(where.id);
        if (!proj || proj.founderId !== where.founderId) return Promise.resolve(null);
        return Promise.resolve({ ...proj });
      },
    );
    mockPrisma.project.findUnique.mockImplementation(({ where }: { where: { id?: string } }) => {
      if (where.id) return Promise.resolve(projectStore.get(where.id) ?? null);
      return Promise.resolve(null);
    });
    mockPrisma.project.findUniqueOrThrow.mockImplementation(
      ({ where }: { where: { id?: string } }) => {
        const proj = where.id ? projectStore.get(where.id) : undefined;
        if (!proj) throw new Error('Project not found');
        return Promise.resolve(proj);
      },
    );
    mockPrisma.domain.findUnique.mockImplementation(
      ({ where }: { where: { projectId?: string; id?: string } }) => {
        if (where.projectId) return Promise.resolve(domainStore.get(where.projectId) ?? null);
        if (where.id) {
          const found = Array.from(domainStore.values()).find((d) => d.id === where.id);
          return Promise.resolve(found ?? null);
        }
        return Promise.resolve(null);
      },
    );
    mockPrisma.suppression.findUnique.mockResolvedValue(null);
    mockPrisma.emailSendLog.findUnique.mockResolvedValue(null);
    mockPrisma.apiKey.findUnique.mockResolvedValue(null);
  });

  // ── 1. No JWT → 401 ──────────────────────────────────────────────────────

  it('returns 401 when no JWT is provided', async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/settings/test-email`)
      .expect(401);
  });

  // ── 2. Trial path (dkimVerified=false) → 200, From = hello@<parent> ─

  it('returns 200 + messageId on trial path; From uses the bare local-part on the parent (no plus-slug)', async () => {
    domainStore.set(PROJECT_ID, {
      id: DOMAIN_ID,
      projectId: PROJECT_ID,
      name: 'acme.io',
      postmarkDomainId: '123',
      dkimHost: 'pm._domainkey.acme.io',
      dkimTextValue: 'v=DKIM1;...',
      returnPathCnameValue: 'pm-bounces.acme.io',
      dkimVerified: false,
      dkimVerifiedAt: null,
      transientSendActive: true,
      postmarkSignatureId: null,
      signaturePendingDelete: false,
      status: 'pending_dns',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const token = makeJwt(OWNER_FOUNDER_ID);

    const res = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/settings/test-email`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // Response wrapped by EnvelopeInterceptor as { data: ... }.
    const body = (res.body as { data: { ok: boolean; messageId?: string } }).data;
    expect(body.ok).toBe(true);
    expect(body.messageId).toBeDefined();

    // Trial-parent From is a bare localpart — no slug plus-addressing. The slug
    // was dropped to match SendOrchestrator.resolveFromAddress: plus-addressing
    // on a shared trial subdomain reads as spoofing to Gmail and hurts inbox
    // placement, and inbound replies route via projectId metadata, not the slug.
    expect(senderCalls.length).toBe(1);
    expect(senderCalls[0].from).toBe('hello@send.vibefollow.com');
  });

  // ── 3. Verified path (dkimVerified=true) → 200, From = hello@<domain.name> ─

  it('returns 200 + messageId on verified path; From uses founder domain', async () => {
    domainStore.set(PROJECT_ID, {
      id: DOMAIN_ID,
      projectId: PROJECT_ID,
      name: 'acme.io',
      postmarkDomainId: '123',
      dkimHost: 'pm._domainkey.acme.io',
      dkimTextValue: 'v=DKIM1;...',
      returnPathCnameValue: 'pm-bounces.acme.io',
      dkimVerified: true,
      dkimVerifiedAt: new Date(),
      transientSendActive: false,
      postmarkSignatureId: null,
      signaturePendingDelete: false,
      status: 'verified',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const token = makeJwt(OWNER_FOUNDER_ID);

    const res = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/settings/test-email`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // Response wrapped by EnvelopeInterceptor as { data: ... }.
    const body = (res.body as { data: { ok: boolean; messageId?: string } }).data;
    expect(body.ok).toBe(true);
    expect(body.messageId).toBeDefined();

    // From address must use the founder's own domain.
    expect(senderCalls.length).toBe(1);
    expect(senderCalls[0].from).toBe('hello@acme.io');
  });

  // ── 4. No Domain row → trial-parent fallback (200) ───────────────────────
  // The reveal step's starter-email sample sends happen BEFORE domain setup
  // (wizard step 2 vs step 4), so a missing Domain row must not block test
  // sends — resolveFromAddress ignores the domain name on the unverified
  // path anyway. Founder test-sends via the trial parent are explicitly
  // allowed pre-verification (draft-lifecycle contract).

  it('returns 200 via the trial parent when no Domain row exists', async () => {
    domainStore.clear();

    const token = makeJwt(OWNER_FOUNDER_ID);

    const res = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/settings/test-email`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const body = (res.body as { data: { ok: boolean; messageId?: string } }).data;
    expect(body.ok).toBe(true);
    expect(body.messageId).toBeDefined();

    expect(senderCalls.length).toBe(1);
    expect(senderCalls[0].from).toBe('hello@send.vibefollow.com');
  });

  // ── 5. Foreign founder → 404 ─────────────────────────────────────────────

  it('returns 404 when called by a founder who does not own the project', async () => {
    const token = makeJwt(FOREIGN_FOUNDER_ID);

    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/settings/test-email`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });
});
