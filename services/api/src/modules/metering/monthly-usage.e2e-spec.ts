/**
 * MonthlyUsageController E2E tests.
 *
 * Uses an in-memory Map-based PrismaService mock — no real DB required.
 * Redis (BullMQ) is required for the full AppModule bootstrap; the suite is
 * skipped automatically when REDIS_URL is unset (mirrors the draft-orchestrator
 * int-spec pattern for DATABASE_URL).
 *
 * Tests:
 *  - GET 200 with envelope {data: rollup} for authenticated founder
 *  - GET 401 when no JWT is presented
 *  - GET 404 when project belongs to a different founder (cross-founder)
 *  - GET 200 defaults to current month when yearMonth query param is absent
 *
 * TZ=UTC enforced by jest.setup.cjs.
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

import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Server } from 'http';
import { JwtService } from '@nestjs/jwt';
import { DateTime } from 'luxon';
import { AppModule } from '../../app.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GoogleStrategy } from '../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';

// Skip suite when REDIS_URL is unset (no Redis available locally)
const redisUrl = process.env['REDIS_URL'];
const describeOrSkip = redisUrl ? describe : describe.skip;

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

interface MonthlyUsageRow {
  id: string;
  projectId: string;
  yearMonth: string;
  emailsSent: number;
  draftsQueued: number;
  repliesReceived: number;
  recomputedAt: Date | null;
}

// ── Stores ────────────────────────────────────────────────────────────────────

let idCounter = 0;
function nextId(): string {
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const founderStore = new Map<string, FounderRow>();
const projectStore = new Map<string, ProjectRow>();
const monthlyUsageStore = new Map<string, MonthlyUsageRow>();

function resetStores(): void {
  founderStore.clear();
  projectStore.clear();
  monthlyUsageStore.clear();
  idCounter = 0;
}

function seedFounder(overrides: { email: string } & Partial<FounderRow>): FounderRow {
  const row: FounderRow = {
    id: nextId(),
    passwordHash: null,
    googleSub: null,
    name: null,
    avatarUrl: null,
    status: 'active',
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
  founderStore.set(row.id, row);
  return row;
}

function seedProject(
  overrides: {
    founderId: string;
    name: string;
    timezone: string;
  } & Partial<ProjectRow>,
): ProjectRow {
  const row: ProjectRow = {
    id: nextId(),
    status: 'active',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
  projectStore.set(row.id, row);
  return row;
}

function seedMonthlyUsage(
  overrides: {
    projectId: string;
    yearMonth: string;
  } & Partial<MonthlyUsageRow>,
): MonthlyUsageRow {
  const row: MonthlyUsageRow = {
    id: nextId(),
    emailsSent: 0,
    draftsQueued: 0,
    repliesReceived: 0,
    recomputedAt: new Date(),
    ...overrides,
  };
  monthlyUsageStore.set(`${row.projectId}:${row.yearMonth}`, row);
  return row;
}

// ── MockPrisma factory ────────────────────────────────────────────────────────

function makeMockPrisma() {
  return {
    founder: {
      findUnique: jest.fn(
        ({ where }: { where: { id?: string; email?: string; googleSub?: string } }) => {
          for (const row of founderStore.values()) {
            if (where.id && row.id === where.id) return Promise.resolve(row);
            if (where.email && row.email.toLowerCase() === where.email.toLowerCase())
              return Promise.resolve(row);
            if (where.googleSub !== undefined && row.googleSub === where.googleSub)
              return Promise.resolve(row);
          }
          return Promise.resolve(null);
        },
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
        const updated = { ...existing, ...data, updatedAt: new Date() };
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
          orderBy?: unknown;
        }) => {
          const results = Array.from(projectStore.values()).filter(
            (p) => p.founderId === opts.where.founderId,
          );
          const skip = opts.skip ?? 0;
          const take = opts.take ?? results.length;
          return Promise.resolve(results.slice(skip, skip + take));
        },
      ),
      count: jest.fn((opts: { where: { founderId: string } }) =>
        Promise.resolve(
          Array.from(projectStore.values()).filter((p) => p.founderId === opts.where.founderId)
            .length,
        ),
      ),
      findFirst: jest.fn((opts: { where: { id: string; founderId: string } }) =>
        Promise.resolve(
          Array.from(projectStore.values()).find(
            (p) => p.id === opts.where.id && p.founderId === opts.where.founderId,
          ) ?? null,
        ),
      ),
      findUniqueOrThrow: jest.fn((opts: { where: { id: string }; select?: unknown }) => {
        const row = projectStore.get(opts.where.id);
        if (!row) throw new Error(`Project ${opts.where.id} not found`);
        return Promise.resolve(row);
      }),
    },
    monthlyUsage: {
      findUnique: jest.fn(
        (opts: { where: { projectId_yearMonth: { projectId: string; yearMonth: string } } }) => {
          const key = `${opts.where.projectId_yearMonth.projectId}:${opts.where.projectId_yearMonth.yearMonth}`;
          return Promise.resolve(monthlyUsageStore.get(key) ?? null);
        },
      ),
      upsert: jest.fn(
        (opts: {
          where: { projectId_yearMonth: { projectId: string; yearMonth: string } };
          create: MonthlyUsageRow;
          update: Partial<MonthlyUsageRow>;
        }) => {
          const key = `${opts.where.projectId_yearMonth.projectId}:${opts.where.projectId_yearMonth.yearMonth}`;
          const existing = monthlyUsageStore.get(key);
          const row: MonthlyUsageRow = existing
            ? { ...existing, ...opts.update }
            : { ...opts.create, id: nextId() };
          monthlyUsageStore.set(key, row);
          return Promise.resolve(row);
        },
      ),
    },
    emailSendLog: {
      count: jest.fn().mockResolvedValue(0),
      // monthly-usage.service computes live sender-quality via groupBy; the
      // mock needs to surface this method or the controller 500s when the
      // sender-quality block runs.
      groupBy: jest.fn().mockResolvedValue([]),
    },
    draft: {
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

// ── MockGoogleStrategy ────────────────────────────────────────────────────────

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

// ── JWT helper ────────────────────────────────────────────────────────────────

function issueToken(jwtService: JwtService, founderId: string): string {
  return jwtService.sign({ sub: founderId });
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describeOrSkip('GET /api/projects/:projectId/usage (e2e)', () => {
  let app: INestApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let jwtService: JwtService;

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
    if (app) {
      await app.close();
    }
  });

  beforeEach(() => {
    resetStores();
  });

  // ── 200 with explicit yearMonth ──────────────────────────────────────────

  it('returns 200 with envelope {data: rollup} for authenticated founder', async () => {
    const founder = seedFounder({ email: 'founder@test.com' });
    const project = seedProject({ founderId: founder.id, name: 'My SaaS', timezone: 'UTC' });
    seedMonthlyUsage({ projectId: project.id, yearMonth: '2026-03', emailsSent: 42 });

    const token = issueToken(jwtService, founder.id);
    const server = app.getHttpServer() as Server;

    const res = await request(server)
      .get(`/api/projects/${project.id}/usage?yearMonth=2026-03`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const body = res.body as { data: { projectId: string; yearMonth: string; emailsSent: number } };
    expect(body).toHaveProperty('data');
    expect(body.data.projectId).toBe(project.id);
    expect(body.data.yearMonth).toBe('2026-03');
    expect(body.data.emailsSent).toBe(42);
  });

  // ── 401 no JWT ───────────────────────────────────────────────────────────

  it('returns 401 when no JWT is presented', async () => {
    const founder = seedFounder({ email: 'anon@test.com' });
    const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
    const server = app.getHttpServer() as Server;

    await request(server).get(`/api/projects/${project.id}/usage`).expect(401);
  });

  // ── 404 cross-founder ────────────────────────────────────────────────────

  it('returns 404 when project belongs to a different founder', async () => {
    const founderA = seedFounder({ email: 'founderA@test.com' });
    const founderB = seedFounder({ email: 'founderB@test.com' });
    const projectB = seedProject({ founderId: founderB.id, name: 'B Project', timezone: 'UTC' });

    const tokenA = issueToken(jwtService, founderA.id);
    const server = app.getHttpServer() as Server;

    const res = await request(server)
      .get(`/api/projects/${projectB.id}/usage`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(404);

    const body = res.body as { errors: Array<{ code: string }> };
    expect(body).toHaveProperty('errors');
  });

  // ── Default to current month ─────────────────────────────────────────────

  it('defaults to current month when yearMonth query param is absent', async () => {
    const founder = seedFounder({ email: 'default-month@test.com' });
    const project = seedProject({ founderId: founder.id, name: 'SaaS', timezone: 'UTC' });

    const currentYearMonth = DateTime.utc().toFormat('yyyy-MM');
    seedMonthlyUsage({
      projectId: project.id,
      yearMonth: currentYearMonth,
      emailsSent: 7,
    });

    const token = issueToken(jwtService, founder.id);
    const server = app.getHttpServer() as Server;

    const res = await request(server)
      .get(`/api/projects/${project.id}/usage`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const body = res.body as { data: { yearMonth: string; emailsSent: number } };
    expect(body.data.yearMonth).toBe(currentYearMonth);
    expect(body.data.emailsSent).toBe(7);
  });
});
