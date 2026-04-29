/**
 * Onboarding step 6 e2e — domain-auth wizard (no SMTP credentials).
 *
 * Uses an in-memory Map-based PrismaService mock + mocked Postmark clients.
 * Does NOT require a live PostgreSQL, Redis, or Postmark instance.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Flow verified:
 *  1. POST /api/projects/:id/email-domain — returns 201 with DNS records.
 *     Postmark Domains client returns { id, dkimHost, dkimTextValue, returnPathCNAMEValue }.
 *     Postmark Signatures client returns { id, fromEmail, confirmed }.
 *  2. GET  /api/projects/:id/email-domain — status: pending_dns, transientSendActive: true,
 *     dkimVerified: false.
 *  3. flipToVerified(domainId) — simulates the DKIM-poll worker completing verification.
 *     Signatures client deleteSignature is called once and succeeds.
 *  4. GET again — status: verified, transientSendActive: false, dkimVerified: true.
 *  5. Assert: at NO point was any smtp* or fromAddress field persisted via settings.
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
process.env['POSTMARK_TRIAL_PARENT_DOMAIN'] = 'send.aifollowups.com';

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
import { PostmarkDomainsClient } from './clients/postmark-domains.client.js';
import { PostmarkSignaturesClient } from './clients/postmark-signatures.client.js';
import { EmailDomainService } from './email-domain.service.js';
import { DKIM_POLL_QUEUE_NAME } from './dkim-poll.constants.js';

// ── ID helpers ─────────────────────────────────────────────────────────────────

let idCounter = 0;
function nextId() {
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ── Test data ──────────────────────────────────────────────────────────────────

const FOUNDER_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '33333333-3333-4333-8333-333333333333';

// ── In-memory stores ───────────────────────────────────────────────────────────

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

interface SettingRow {
  id: string;
  projectId: string;
  autoSendEnabled: boolean;
  deadlineHours: number;
  frequencyPreset: string;
  quietHoursStart: number;
  quietHoursEnd: number;
  replyTo: string | null;
  updatedAt: Date;
  createdAt: Date;
}

let founderStore: Map<string, FounderRow>;
let projectStore: Map<string, ProjectRow>;
let domainStore: Map<string, DomainRow>; // keyed by domainId
let domainByProjectStore: Map<string, string>; // projectId → domainId
let settingStore: Map<string, SettingRow>; // keyed by projectId
/** Tracks all data passed to setting create/update to detect smtp* field leaks. */
let settingMutationArgs: Array<Record<string, unknown>>;

function resetStores() {
  founderStore = new Map();
  projectStore = new Map();
  domainStore = new Map();
  domainByProjectStore = new Map();
  settingStore = new Map();
  settingMutationArgs = [];
  idCounter = 0;
}

// ── Mock Prisma ────────────────────────────────────────────────────────────────

function makeMockPrisma() {
  const self = {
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
      findUniqueOrThrow: jest.fn(
        ({ where, select }: { where: { id?: string }; select?: Record<string, boolean> }) => {
          const proj = where.id ? projectStore.get(where.id) : undefined;
          if (!proj) throw new Error('Project not found');
          if (select) {
            const partial: Record<string, unknown> = {};
            for (const key of Object.keys(select)) {
              partial[key] = proj[key as keyof ProjectRow];
            }
            return Promise.resolve(partial);
          }
          return Promise.resolve(proj);
        },
      ),
      findMany: jest.fn().mockResolvedValue([]),
    },
    domain: {
      findUnique: jest.fn(({ where }: { where: { projectId?: string; id?: string } }) => {
        if (where.projectId) {
          const domainId = domainByProjectStore.get(where.projectId);
          if (!domainId) return Promise.resolve(null);
          return Promise.resolve(domainStore.get(domainId) ?? null);
        }
        if (where.id) return Promise.resolve(domainStore.get(where.id) ?? null);
        return Promise.resolve(null);
      }),
      findUniqueOrThrow: jest.fn(({ where }: { where: { id?: string } }) => {
        if (where.id) {
          const row = domainStore.get(where.id);
          if (!row) throw new Error(`Domain ${where.id} not found`);
          return Promise.resolve(row);
        }
        throw new Error('Domain not found — no id in where clause');
      }),
      create: jest.fn(({ data }: { data: Partial<DomainRow> }) => {
        const id = nextId();
        const row: DomainRow = {
          id,
          projectId: data.projectId!,
          name: data.name!,
          postmarkDomainId: data.postmarkDomainId ?? null,
          dkimHost: data.dkimHost ?? null,
          dkimTextValue: data.dkimTextValue ?? null,
          returnPathCnameValue: data.returnPathCnameValue ?? null,
          dkimVerified: data.dkimVerified ?? false,
          dkimVerifiedAt: data.dkimVerifiedAt ?? null,
          transientSendActive: data.transientSendActive ?? false,
          postmarkSignatureId: data.postmarkSignatureId ?? null,
          signaturePendingDelete: data.signaturePendingDelete ?? false,
          status: data.status ?? 'pending_dns',
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        domainStore.set(row.id, row);
        domainByProjectStore.set(row.projectId, row.id);
        return Promise.resolve(row);
      }),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<DomainRow> }) => {
        const existing = domainStore.get(where.id);
        if (!existing) throw new Error(`Domain ${where.id} not found`);
        const updated: DomainRow = { ...existing, ...data, updatedAt: new Date() };
        domainStore.set(where.id, updated);
        return Promise.resolve(updated);
      }),
    },
    setting: {
      findUnique: jest.fn(({ where }: { where: { projectId?: string; id?: string } }) => {
        if (where.projectId) return Promise.resolve(settingStore.get(where.projectId) ?? null);
        return Promise.resolve(null);
      }),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        settingMutationArgs.push(data);
        const id = nextId();
        const row: SettingRow = {
          id,
          projectId: data['projectId'] as string,
          autoSendEnabled: (data['autoSendEnabled'] as boolean | undefined) ?? true,
          deadlineHours: (data['deadlineHours'] as number | undefined) ?? 3,
          frequencyPreset: (data['frequencyPreset'] as string | undefined) ?? 'balanced',
          quietHoursStart: (data['quietHoursStart'] as number | undefined) ?? 22,
          quietHoursEnd: (data['quietHoursEnd'] as number | undefined) ?? 8,
          replyTo: (data['replyTo'] as string | null | undefined) ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        settingStore.set(row.projectId, row);
        return Promise.resolve(row);
      }),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { projectId?: string; id?: string };
          data: Record<string, unknown>;
        }) => {
          settingMutationArgs.push(data);
          const key = where.projectId ?? '';
          const existing = settingStore.get(key);
          if (!existing) throw new Error('Setting not found');
          const updated = { ...existing, ...data, updatedAt: new Date() };
          settingStore.set(key, updated);
          return Promise.resolve(updated);
        },
      ),
      upsert: jest.fn(
        ({
          create,
          update,
        }: {
          where: { projectId?: string };
          create: Record<string, unknown>;
          update: Record<string, unknown>;
        }) => {
          settingMutationArgs.push({ create, update });
          return Promise.resolve({});
        },
      ),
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
      findMany: jest.fn().mockResolvedValue([]),
    },
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),
    $transaction: jest
      .fn()
      .mockImplementation((cb: (tx: ReturnType<typeof makeMockPrisma>) => Promise<unknown>) => {
        if (typeof cb === 'function') return Promise.resolve(cb(self));
        return Promise.resolve(cb);
      }),
  };
  return self;
}

// ── Mock GoogleStrategy ────────────────────────────────────────────────────────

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

// ── JWT helper ─────────────────────────────────────────────────────────────────

function makeJwt(founderId: string): string {
  const jwt = new JwtService({ secret: process.env['JWT_SECRET'] });
  return jwt.sign({ sub: founderId });
}

// ── Suite ──────────────────────────────────────────────────────────────────────

describe('Onboarding Step 6 — domain-auth wizard (e2e)', () => {
  let app: NestExpressApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let redisClient: Redis;
  let mockDomainsClient: {
    createDomain: jest.Mock;
    getDomain: jest.Mock;
    verifyDkim: jest.Mock;
  };
  let mockSignaturesClient: {
    createSignature: jest.Mock;
    deleteSignature: jest.Mock;
  };
  let emailDomainService: EmailDomainService;

  beforeAll(async () => {
    resetStores();
    mockPrisma = makeMockPrisma();
    redisClient = new IORedisMock();

    // Mock PostmarkDomainsClient — returns pre-canned domain record.
    mockDomainsClient = {
      createDomain: jest.fn().mockResolvedValue({
        id: 99001,
        dkimHost: 'pm._domainkey.acme.io',
        dkimTextValue: 'v=DKIM1; k=rsa; p=MIGfMA0G',
        returnPathCNAMEValue: 'pm-bounces.acme.io',
        dkimVerified: false,
      }),
      getDomain: jest.fn().mockResolvedValue({
        id: 99001,
        dkimHost: 'pm._domainkey.acme.io',
        dkimTextValue: 'v=DKIM1; k=rsa; p=MIGfMA0G',
        returnPathCNAMEValue: 'pm-bounces.acme.io',
        dkimVerified: true, // verified on poll
      }),
      verifyDkim: jest.fn().mockResolvedValue({ dkimUpdateStatus: 'Success', dkimVerified: true }),
    };

    // Mock PostmarkSignaturesClient.
    mockSignaturesClient = {
      createSignature: jest.fn().mockResolvedValue({
        id: 88001,
        fromEmail: 'hello@test-project.send.aifollowups.com',
        confirmed: false,
      }),
      deleteSignature: jest.fn().mockResolvedValue(undefined),
    };

    // Seed founder + project.
    founderStore.set(FOUNDER_ID, {
      id: FOUNDER_ID,
      email: 'founder@example.com',
      name: 'Test Founder',
      status: 'active',
      passwordHash: null,
      googleSub: null,
      avatarUrl: null,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    projectStore.set(PROJECT_ID, {
      id: PROJECT_ID,
      founderId: FOUNDER_ID,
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
      .overrideProvider(getQueueToken(DKIM_POLL_QUEUE_NAME))
      .useValue({ add: jest.fn().mockResolvedValue(undefined) })
      .overrideProvider(PostmarkDomainsClient)
      .useValue(mockDomainsClient)
      .overrideProvider(PostmarkSignaturesClient)
      .useValue(mockSignaturesClient)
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

    emailDomainService = moduleRef.get<EmailDomainService>(EmailDomainService);
  });

  afterAll(async () => {
    if (app) await app.close();
    await redisClient.quit();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    settingMutationArgs.length = 0;

    // Re-seed domain store to allow idempotent test runs.
    domainStore.clear();
    domainByProjectStore.clear();

    // Restore mock impls after clearAllMocks.
    mockDomainsClient.createDomain.mockResolvedValue({
      id: 99001,
      dkimHost: 'pm._domainkey.acme.io',
      dkimTextValue: 'v=DKIM1; k=rsa; p=MIGfMA0G',
      returnPathCNAMEValue: 'pm-bounces.acme.io',
      dkimVerified: false,
    });
    mockDomainsClient.getDomain.mockResolvedValue({
      id: 99001,
      dkimHost: 'pm._domainkey.acme.io',
      dkimTextValue: 'v=DKIM1; k=rsa; p=MIGfMA0G',
      returnPathCNAMEValue: 'pm-bounces.acme.io',
      dkimVerified: true,
    });
    mockDomainsClient.verifyDkim.mockResolvedValue({
      dkimUpdateStatus: 'Success',
      dkimVerified: true,
    });
    mockSignaturesClient.createSignature.mockResolvedValue({
      id: 88001,
      fromEmail: 'hello@test-project.send.aifollowups.com',
      confirmed: false,
    });
    mockSignaturesClient.deleteSignature.mockResolvedValue(undefined);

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
    mockPrisma.project.findUniqueOrThrow.mockImplementation(
      ({ where, select }: { where: { id?: string }; select?: Record<string, boolean> }) => {
        const proj = where.id ? projectStore.get(where.id) : undefined;
        if (!proj) throw new Error('Project not found');
        if (select) {
          const partial: Record<string, unknown> = {};
          for (const key of Object.keys(select)) {
            partial[key] = proj[key as keyof ProjectRow];
          }
          return Promise.resolve(partial);
        }
        return Promise.resolve(proj);
      },
    );
    mockPrisma.domain.findUnique.mockImplementation(
      ({ where }: { where: { projectId?: string; id?: string } }) => {
        if (where.projectId) {
          const domainId = domainByProjectStore.get(where.projectId);
          if (!domainId) return Promise.resolve(null);
          return Promise.resolve(domainStore.get(domainId) ?? null);
        }
        if (where.id) return Promise.resolve(domainStore.get(where.id) ?? null);
        return Promise.resolve(null);
      },
    );
    mockPrisma.domain.findUniqueOrThrow.mockImplementation(
      ({ where }: { where: { id?: string } }) => {
        if (where.id) {
          const row = domainStore.get(where.id);
          if (!row) throw new Error(`Domain ${where.id} not found`);
          return Promise.resolve(row);
        }
        throw new Error('Domain not found — no id in where clause');
      },
    );
    mockPrisma.domain.create.mockImplementation(({ data }: { data: Partial<DomainRow> }) => {
      const id = nextId();
      const row: DomainRow = {
        id,
        projectId: data.projectId!,
        name: data.name!,
        postmarkDomainId: data.postmarkDomainId ?? null,
        dkimHost: data.dkimHost ?? null,
        dkimTextValue: data.dkimTextValue ?? null,
        returnPathCnameValue: data.returnPathCnameValue ?? null,
        dkimVerified: data.dkimVerified ?? false,
        dkimVerifiedAt: data.dkimVerifiedAt ?? null,
        transientSendActive: data.transientSendActive ?? false,
        postmarkSignatureId: data.postmarkSignatureId ?? null,
        signaturePendingDelete: data.signaturePendingDelete ?? false,
        status: data.status ?? 'pending_dns',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      domainStore.set(row.id, row);
      domainByProjectStore.set(row.projectId, row.id);
      return Promise.resolve(row);
    });
    mockPrisma.domain.update.mockImplementation(
      ({ where, data }: { where: { id: string }; data: Partial<DomainRow> }) => {
        const existing = domainStore.get(where.id);
        if (!existing) throw new Error(`Domain ${where.id} not found`);
        const updated: DomainRow = { ...existing, ...data, updatedAt: new Date() };
        domainStore.set(where.id, updated);
        return Promise.resolve(updated);
      },
    );
  });

  // ── Step 1: Register domain → DNS records returned ──────────────────────────

  it('POST /email-domain returns 201 with dnsRecords and domain in pending_dns state', async () => {
    const token = makeJwt(FOUNDER_ID);

    const res = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/email-domain`)
      .set('Authorization', `Bearer ${token}`)
      .send({ domain: 'acme.io' })
      .expect(201);

    const body = res.body as {
      domain: {
        status: string;
        dkimVerified: boolean;
        transientSendActive: boolean;
        postmarkDomainId: string;
        postmarkSignatureId: string;
      };
      dnsRecords: {
        dkimHost: string;
        dkimTextValue: string;
        returnPathCnameValue: string;
        recommendedDmarcTxt: string;
      };
    };

    // Postmark domain was created.
    expect(mockDomainsClient.createDomain).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'acme.io' }),
    );

    // Postmark signature was created.
    expect(mockSignaturesClient.createSignature).toHaveBeenCalledTimes(1);

    // Domain persisted with correct initial state.
    expect(body.domain.status).toBe('pending_dns');
    expect(body.domain.dkimVerified).toBe(false);
    expect(body.domain.transientSendActive).toBe(true);
    expect(body.domain.postmarkDomainId).toBe('99001');
    expect(body.domain.postmarkSignatureId).toBe('88001');

    // DNS records returned.
    expect(body.dnsRecords.dkimHost).toBe('pm._domainkey.acme.io');
    expect(body.dnsRecords.dkimTextValue).toContain('v=DKIM1');
    expect(body.dnsRecords.returnPathCnameValue).toBe('pm-bounces.acme.io');
    expect(body.dnsRecords.recommendedDmarcTxt).toContain('v=DMARC1');
  });

  // ── Step 2: GET domain → pending_dns, transientSendActive=true, dkimVerified=false ──

  it('GET /email-domain returns pending_dns with transientSendActive=true and dkimVerified=false', async () => {
    // Register domain first.
    const token = makeJwt(FOUNDER_ID);
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/email-domain`)
      .set('Authorization', `Bearer ${token}`)
      .send({ domain: 'acme.io' })
      .expect(201);

    // Now GET.
    const res = await request(app.getHttpServer())
      .get(`/api/projects/${PROJECT_ID}/email-domain`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const body = res.body as {
      domain: { status: string; dkimVerified: boolean; transientSendActive: boolean };
    };

    expect(body.domain.status).toBe('pending_dns');
    expect(body.domain.dkimVerified).toBe(false);
    expect(body.domain.transientSendActive).toBe(true);
  });

  // ── Step 3 & 4: flipToVerified → status=verified, transientSendActive=false ──

  it('after flipToVerified(), GET returns status=verified with dkimVerified=true and transientSendActive=false', async () => {
    const token = makeJwt(FOUNDER_ID);

    // Register domain.
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/email-domain`)
      .set('Authorization', `Bearer ${token}`)
      .send({ domain: 'acme.io' })
      .expect(201);

    // Retrieve the created domain ID.
    const domainId = domainByProjectStore.get(PROJECT_ID);
    expect(domainId).toBeDefined();

    // Simulate DKIM-poll worker calling flipToVerified.
    await emailDomainService.flipToVerified(domainId!);

    // Signature must have been deleted.
    expect(mockSignaturesClient.deleteSignature).toHaveBeenCalledTimes(1);
    expect(mockSignaturesClient.deleteSignature).toHaveBeenCalledWith(88001);

    // GET to verify final state.
    const res = await request(app.getHttpServer())
      .get(`/api/projects/${PROJECT_ID}/email-domain`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const body = res.body as {
      domain: { status: string; dkimVerified: boolean; transientSendActive: boolean };
    };

    expect(body.domain.status).toBe('verified');
    expect(body.domain.dkimVerified).toBe(true);
    expect(body.domain.transientSendActive).toBe(false);
  });

  // ── Step 5: No smtp* fields ever written to settings ─────────────────────────

  it('no smtp* or fromAddress fields are ever set on the settings store throughout the entire flow', async () => {
    const token = makeJwt(FOUNDER_ID);

    // Full wizard flow.
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/email-domain`)
      .set('Authorization', `Bearer ${token}`)
      .send({ domain: 'acme.io' })
      .expect(201);

    const domainId = domainByProjectStore.get(PROJECT_ID);
    if (domainId) {
      await emailDomainService.flipToVerified(domainId);
    }

    // Assert: no setting mutation contained smtp* or fromAddress.
    const smtpFields = [
      'smtpHost',
      'smtpPort',
      'smtpUser',
      'smtpPass',
      'smtpCredentialsEncrypted',
      'fromAddress',
    ];
    for (const mutation of settingMutationArgs) {
      const flatKeys = Object.keys(
        typeof mutation['create'] === 'object' && mutation['create'] !== null
          ? mutation['create']
          : mutation,
      );
      for (const field of smtpFields) {
        expect(flatKeys).not.toContain(field);
      }
    }
  });

  // ── No-auth guard ─────────────────────────────────────────────────────────────

  it('returns 401 when no JWT is provided', async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/email-domain`)
      .send({ domain: 'acme.io' })
      .expect(401);
  });
});
