/**
 * TrackedUsers E2E test suite.
 * Uses an in-memory Map-based PrismaService mock — no real DB required.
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

import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Server } from 'http';
import { JwtService } from '@nestjs/jwt';
import { AppModule } from '../../app.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GoogleStrategy } from '../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';

// ── Response-shape types ──────────────────────────────────────────────────────

type KeyActionProgressDto = {
  name: string;
  count: number;
  requiredCount: number;
  satisfied: boolean;
};

type TrackedUserProfileDto = {
  id: string;
  externalUserId: string;
  email: string | null;
  timezone: string | null;
  lifecycleStage: string;
  engagementScore: number;
  lastEventAt: string | null;
  daysSinceLastEvent: number | null;
  keyActionsDone: KeyActionProgressDto[];
  keyActionsMissing: KeyActionProgressDto[];
  createdAt: string;
  updatedAt: string;
};

type ProfileBody = { data: TrackedUserProfileDto };
type ErrorBody = { errors: Array<{ code: string; message: string; field?: string }> };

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

interface KeyActionRow {
  id: string;
  projectId: string;
  name: string;
  eventNames: string[];
  requiredCount: number;
  weight: number;
  position: number;
  isConversion: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface TrackedUserRow {
  id: string;
  projectId: string;
  externalUserId: string;
  email: string | null;
  timezone: string | null;
  lifecycleStage: string;
  engagementScore: number;
  lastEventAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface EventRow {
  id: string;
  trackedUserId: string;
  projectId: string;
  name: string;
  occurredAt: Date;
  createdAt: Date;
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
let keyActionStore: Map<string, KeyActionRow>;
let trackedUserStore: Map<string, TrackedUserRow>;
let eventStore: Map<string, EventRow>;

function resetStores() {
  founderStore = new Map();
  projectStore = new Map();
  keyActionStore = new Map();
  trackedUserStore = new Map();
  eventStore = new Map();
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

function seedKeyAction(
  overrides: Partial<KeyActionRow> & { projectId: string; name: string },
): KeyActionRow {
  const row: KeyActionRow = {
    id: overrides.id ?? nextId(),
    projectId: overrides.projectId,
    name: overrides.name,
    eventNames: overrides.eventNames ?? [],
    requiredCount: overrides.requiredCount ?? 1,
    weight: overrides.weight ?? 1,
    position: overrides.position ?? 0,
    isConversion: overrides.isConversion ?? false,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  keyActionStore.set(row.id, row);
  return row;
}

function seedTrackedUser(
  overrides: Partial<TrackedUserRow> & { projectId: string; externalUserId: string },
): TrackedUserRow {
  const row: TrackedUserRow = {
    id: overrides.id ?? nextId(),
    projectId: overrides.projectId,
    externalUserId: overrides.externalUserId,
    email: overrides.email ?? null,
    timezone: overrides.timezone ?? null,
    lifecycleStage: overrides.lifecycleStage ?? 'onboarding',
    engagementScore: overrides.engagementScore ?? 0,
    lastEventAt: overrides.lastEventAt ?? null,
    createdAt: overrides.createdAt ?? new Date(),
    updatedAt: overrides.updatedAt ?? new Date(),
  };
  trackedUserStore.set(row.id, row);
  return row;
}

function seedEvent(
  overrides: Partial<EventRow> & { trackedUserId: string; projectId: string; name: string },
): EventRow {
  const row: EventRow = {
    id: overrides.id ?? nextId(),
    trackedUserId: overrides.trackedUserId,
    projectId: overrides.projectId,
    name: overrides.name,
    occurredAt: overrides.occurredAt ?? new Date(),
    createdAt: new Date(),
  };
  eventStore.set(row.id, row);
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

function findFirstTrackedUser(opts: {
  where: { id: string; projectId: string };
}): Promise<TrackedUserRow | null> {
  return Promise.resolve(
    Array.from(trackedUserStore.values()).find(
      (u) => u.id === opts.where.id && u.projectId === opts.where.projectId,
    ) ?? null,
  );
}

function findManyKeyActions(opts: {
  where: { projectId: string };
  orderBy?: { position?: 'asc' | 'desc' };
}): Promise<KeyActionRow[]> {
  const results = Array.from(keyActionStore.values()).filter(
    (ka) => ka.projectId === opts.where.projectId,
  );
  if (opts.orderBy?.position === 'asc') {
    results.sort((a, b) => a.position - b.position);
  } else if (opts.orderBy?.position === 'desc') {
    results.sort((a, b) => b.position - a.position);
  }
  return Promise.resolve(results);
}

// event.groupBy mock: groups events by name, filtered by where clause, returns _count._all
function groupByEventName(opts: {
  by: string[];
  where: { trackedUserId: string; occurredAt?: { gte?: Date } };
  _count: { _all: boolean };
}): Promise<Array<{ name: string; _count: { _all: number } }>> {
  const filtered = Array.from(eventStore.values()).filter((ev) => {
    if (ev.trackedUserId !== opts.where.trackedUserId) return false;
    if (opts.where.occurredAt?.gte && ev.occurredAt < opts.where.occurredAt.gte) return false;
    return true;
  });

  const countByName = new Map<string, number>();
  for (const ev of filtered) {
    countByName.set(ev.name, (countByName.get(ev.name) ?? 0) + 1);
  }

  return Promise.resolve(
    Array.from(countByName.entries()).map(([name, count]) => ({
      name,
      _count: { _all: count },
    })),
  );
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
      create: jest.fn(({ data }: { data: { founderId: string; name: string; timezone: string } }) =>
        Promise.resolve(seedProject(data)),
      ),
      findMany: jest.fn((opts: { where: { founderId: string } }) =>
        Promise.resolve(
          Array.from(projectStore.values()).filter((p) => p.founderId === opts.where.founderId),
        ),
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
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    keyAction: {
      findMany: jest.fn(
        (opts: { where: { projectId: string }; orderBy?: { position?: 'asc' | 'desc' } }) =>
          findManyKeyActions(opts),
      ),
    },
    trackedUser: {
      findFirst: jest.fn((opts: { where: { id: string; projectId: string } }) =>
        findFirstTrackedUser(opts),
      ),
      findMany: jest.fn(
        (opts: {
          where: { projectId: string; lifecycleStage?: string; email?: { contains: string } };
          skip?: number;
          take?: number;
        }) => {
          let rows = Array.from(trackedUserStore.values()).filter(
            (u) => u.projectId === opts.where.projectId,
          );
          if (opts.where.lifecycleStage) {
            rows = rows.filter((u) => u.lifecycleStage === opts.where.lifecycleStage);
          }
          if (opts.where.email?.contains) {
            const search = opts.where.email.contains.toLowerCase();
            rows = rows.filter((u) => u.email?.toLowerCase().includes(search));
          }
          const skip = opts.skip ?? 0;
          const take = opts.take ?? 50;
          return Promise.resolve(rows.slice(skip, skip + take));
        },
      ),
      count: jest.fn(
        (opts: {
          where: { projectId: string; lifecycleStage?: string; email?: { contains: string } };
        }) => {
          let rows = Array.from(trackedUserStore.values()).filter(
            (u) => u.projectId === opts.where.projectId,
          );
          if (opts.where.lifecycleStage) {
            rows = rows.filter((u) => u.lifecycleStage === opts.where.lifecycleStage);
          }
          if (opts.where.email?.contains) {
            const search = opts.where.email.contains.toLowerCase();
            rows = rows.filter((u) => u.email?.toLowerCase().includes(search));
          }
          return Promise.resolve(rows.length);
        },
      ),
    },
    event: {
      groupBy: jest.fn(
        (opts: {
          by: string[];
          where: { trackedUserId: string; occurredAt?: { gte?: Date } };
          _count: { _all: boolean };
        }) => groupByEventName(opts),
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

// ── JWT helper ────────────────────────────────────────────────────────────────

function issueToken(jwtService: JwtService, founderId: string): string {
  return jwtService.sign({ sub: founderId });
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('TrackedUsers profile (e2e)', () => {
  let app: INestApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let jwtService: JwtService;

  beforeAll(async () => {
    resetStores();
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

  function rewireMocks() {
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
    mockPrisma.keyAction.findMany.mockImplementation(
      (opts: { where: { projectId: string }; orderBy?: { position?: 'asc' | 'desc' } }) =>
        findManyKeyActions(opts),
    );
    mockPrisma.trackedUser.findFirst.mockImplementation(
      (opts: { where: { id: string; projectId: string } }) => findFirstTrackedUser(opts),
    );
    mockPrisma.trackedUser.findMany.mockImplementation(
      (opts: {
        where: { projectId: string; lifecycleStage?: string; email?: { contains: string } };
        skip?: number;
        take?: number;
      }) => {
        let rows = Array.from(trackedUserStore.values()).filter(
          (u) => u.projectId === opts.where.projectId,
        );
        if (opts.where.lifecycleStage) {
          rows = rows.filter((u) => u.lifecycleStage === opts.where.lifecycleStage);
        }
        if (opts.where.email?.contains) {
          const search = opts.where.email.contains.toLowerCase();
          rows = rows.filter((u) => u.email?.toLowerCase().includes(search));
        }
        const skip = opts.skip ?? 0;
        const take = opts.take ?? 50;
        return Promise.resolve(rows.slice(skip, skip + take));
      },
    );
    mockPrisma.trackedUser.count.mockImplementation(
      (opts: {
        where: { projectId: string; lifecycleStage?: string; email?: { contains: string } };
      }) => {
        let rows = Array.from(trackedUserStore.values()).filter(
          (u) => u.projectId === opts.where.projectId,
        );
        if (opts.where.lifecycleStage) {
          rows = rows.filter((u) => u.lifecycleStage === opts.where.lifecycleStage);
        }
        if (opts.where.email?.contains) {
          const search = opts.where.email.contains.toLowerCase();
          rows = rows.filter((u) => u.email?.toLowerCase().includes(search));
        }
        return Promise.resolve(rows.length);
      },
    );
    mockPrisma.event.groupBy.mockImplementation(
      (opts: {
        by: string[];
        where: { trackedUserId: string; occurredAt?: { gte?: Date } };
        _count: { _all: boolean };
      }) => groupByEventName(opts),
    );
  }

  beforeEach(() => {
    resetStores();
    rewireMocks();
  });

  // ── 401 without JWT ───────────────────────────────────────────────────────

  describe('authentication required', () => {
    it('returns 401 without JWT', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const user = seedTrackedUser({ projectId: project.id, externalUserId: 'ext-1' });
      const server = app.getHttpServer() as Server;

      await request(server)
        .get(`/api/projects/${project.id}/tracked-users/${user.id}/profile`)
        .expect(401);
    });
  });

  // ── 404 cross-founder ─────────────────────────────────────────────────────

  describe('cross-founder ownership enforcement', () => {
    it('returns 404 when project belongs to another founder', async () => {
      const founderA = seedFounder({ email: 'a@test.com' });
      const founderB = seedFounder({ email: 'b@test.com' });
      const projectB = seedProject({ founderId: founderB.id, name: 'B', timezone: 'UTC' });
      const user = seedTrackedUser({ projectId: projectB.id, externalUserId: 'ext-1' });
      const tokenA = issueToken(jwtService, founderA.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${projectB.id}/tracked-users/${user.id}/profile`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(404);

      const body = res.body as ErrorBody;
      expect(body).toHaveProperty('errors');
    });
  });

  // ── 404 cross-project ─────────────────────────────────────────────────────

  describe('cross-project enforcement via findFirst', () => {
    it('returns 404 when trackedUser.projectId !== :projectId', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const projectA = seedProject({ founderId: founder.id, name: 'A', timezone: 'UTC' });
      const projectB = seedProject({ founderId: founder.id, name: 'B', timezone: 'UTC' });
      // User belongs to projectB but we query with projectA
      const user = seedTrackedUser({ projectId: projectB.id, externalUserId: 'ext-1' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${projectA.id}/tracked-users/${user.id}/profile`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);

      const body = res.body as ErrorBody;
      expect(body).toHaveProperty('errors');
      expect(body.errors[0]).toHaveProperty('code', 'tracked_user_not_found');
    });

    it('returns 404 when trackedUser does not exist', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const nonExistentId = '00000000-0000-4000-8000-000000000099';
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${project.id}/tracked-users/${nonExistentId}/profile`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);

      const body = res.body as ErrorBody;
      expect(body).toHaveProperty('errors');
      expect(body.errors[0]).toHaveProperty('code', 'tracked_user_not_found');
    });
  });

  // ── 200 full profile ──────────────────────────────────────────────────────

  describe('GET /api/projects/:projectId/tracked-users/:id/profile', () => {
    it('returns 200 with full profile envelope and all expected fields', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const now = new Date('2025-06-01T12:00:00.000Z');
      const user = seedTrackedUser({
        projectId: project.id,
        externalUserId: 'ext-1',
        email: 'user@example.com',
        timezone: 'America/New_York',
        lifecycleStage: 'activated',
        engagementScore: 15,
        lastEventAt: new Date('2025-05-27T12:00:00.000Z'), // 5 days before "now"
        createdAt: new Date('2025-01-01T00:00:00.000Z'),
      });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${project.id}/tracked-users/${user.id}/profile`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as ProfileBody;
      expect(body).toHaveProperty('data');
      const data = body.data;
      expect(data).toHaveProperty('id', user.id);
      expect(data).toHaveProperty('externalUserId', 'ext-1');
      expect(data).toHaveProperty('email', 'user@example.com');
      expect(data).toHaveProperty('timezone', 'America/New_York');
      expect(data).toHaveProperty('lifecycleStage', 'activated');
      expect(data).toHaveProperty('engagementScore', 15);
      expect(data).toHaveProperty('lastEventAt');
      expect(data).toHaveProperty('daysSinceLastEvent');
      expect(data).toHaveProperty('keyActionsDone');
      expect(data).toHaveProperty('keyActionsMissing');
      expect(data).toHaveProperty('createdAt');
      expect(data).toHaveProperty('updatedAt');
      expect(Array.isArray(data.keyActionsDone)).toBe(true);
      expect(Array.isArray(data.keyActionsMissing)).toBe(true);
      // Suppress unused variable lint warning - we just verified it's set above
      void now;
    });

    it('daysSinceLastEvent is null when lastEventAt is null', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const user = seedTrackedUser({
        projectId: project.id,
        externalUserId: 'ext-1',
        lastEventAt: null,
      });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${project.id}/tracked-users/${user.id}/profile`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as ProfileBody;
      expect(body.data.daysSinceLastEvent).toBeNull();
      expect(body.data.lastEventAt).toBeNull();
    });

    it('daysSinceLastEvent is correct when lastEventAt is set (5 days ago)', async () => {
      jest.useFakeTimers();
      const fixedNow = new Date('2025-06-10T00:00:00.000Z');
      jest.setSystemTime(fixedNow);

      try {
        const founder = seedFounder({ email: 'f@test.com' });
        const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
        const lastEventAt = new Date('2025-06-05T00:00:00.000Z'); // exactly 5 days before fixedNow
        const user = seedTrackedUser({
          projectId: project.id,
          externalUserId: 'ext-1',
          lastEventAt,
          createdAt: new Date('2025-01-01T00:00:00.000Z'),
        });
        const token = issueToken(jwtService, founder.id);
        const server = app.getHttpServer() as Server;

        const res = await request(server)
          .get(`/api/projects/${project.id}/tracked-users/${user.id}/profile`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200);

        const body = res.body as ProfileBody;
        expect(body.data.daysSinceLastEvent).toBe(5);
      } finally {
        jest.useRealTimers();
      }
    });

    it('keyActionsDone and keyActionsMissing partition correctly given seeded data', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });

      // Seed a KeyAction that will be "done" (eventName: 'signed_up', requiredCount: 1)
      seedKeyAction({
        projectId: project.id,
        name: 'Signup',
        eventNames: ['signed_up'],
        requiredCount: 1,
        position: 0,
      });

      // Seed a KeyAction that will be "missing" (eventName: 'purchased', no events)
      seedKeyAction({
        projectId: project.id,
        name: 'Purchase',
        eventNames: ['purchased'],
        requiredCount: 1,
        position: 1,
      });

      const createdAt = new Date('2025-01-01T00:00:00.000Z');
      const user = seedTrackedUser({
        projectId: project.id,
        externalUserId: 'ext-1',
        createdAt,
      });

      // Seed an event that satisfies 'Signup' key action
      seedEvent({
        trackedUserId: user.id,
        projectId: project.id,
        name: 'signed_up',
        occurredAt: new Date('2025-01-02T00:00:00.000Z'),
      });

      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${project.id}/tracked-users/${user.id}/profile`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as ProfileBody;
      expect(body.data.keyActionsDone).toHaveLength(1);
      expect(body.data.keyActionsDone[0]).toHaveProperty('name', 'Signup');
      expect(body.data.keyActionsDone[0]).toHaveProperty('satisfied', true);

      expect(body.data.keyActionsMissing).toHaveLength(1);
      expect(body.data.keyActionsMissing[0]).toHaveProperty('name', 'Purchase');
      expect(body.data.keyActionsMissing[0]).toHaveProperty('satisfied', false);
    });
  });

  // ── GET /api/projects/:projectId/tracked-users (list) ─────────────────────

  describe('GET /api/projects/:projectId/tracked-users', () => {
    it('returns 200 with paginated envelope', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      seedTrackedUser({ projectId: project.id, externalUserId: 'ext-1', email: 'a@example.com' });
      seedTrackedUser({ projectId: project.id, externalUserId: 'ext-2', email: 'b@example.com' });

      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${project.id}/tracked-users`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as {
        data: unknown[];
        meta: { pagination: { total: number; offset: number; limit: number } };
      };
      expect(body.data).toHaveLength(2);
      expect(body.meta.pagination.total).toBe(2);
      expect(body.meta.pagination.offset).toBe(0);
      expect(body.meta.pagination.limit).toBe(50);
    });

    it('returns 401 without auth token', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const server = app.getHttpServer() as Server;

      await request(server).get(`/api/projects/${project.id}/tracked-users`).expect(401);
    });

    it('returns 404 for cross-founder access', async () => {
      const founderA = seedFounder({ email: 'a@test.com' });
      const founderB = seedFounder({ email: 'b@test.com' });
      const projectB = seedProject({ founderId: founderB.id, name: 'B', timezone: 'UTC' });

      const tokenA = issueToken(jwtService, founderA.id);
      const server = app.getHttpServer() as Server;

      await request(server)
        .get(`/api/projects/${projectB.id}/tracked-users`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(404);
    });

    it('filters by lifecycleStage', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      seedTrackedUser({
        projectId: project.id,
        externalUserId: 'ext-1',
        lifecycleStage: 'activated',
      });
      seedTrackedUser({
        projectId: project.id,
        externalUserId: 'ext-2',
        lifecycleStage: 'churned',
      });

      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${project.id}/tracked-users?lifecycleStage=activated`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as { data: unknown[]; meta: { pagination: { total: number } } };
      expect(body.data).toHaveLength(1);
      expect(body.meta.pagination.total).toBe(1);
    });

    it('returns 400 for invalid lifecycleStage', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });

      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      await request(server)
        .get(`/api/projects/${project.id}/tracked-users?lifecycleStage=invalid_stage`)
        .set('Authorization', `Bearer ${token}`)
        .expect(400);
    });

    it('supports pagination via offset and limit', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      for (let i = 0; i < 5; i++) {
        seedTrackedUser({ projectId: project.id, externalUserId: `ext-${i}` });
      }

      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${project.id}/tracked-users?offset=2&limit=2`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as {
        data: unknown[];
        meta: { pagination: { total: number; offset: number; limit: number } };
      };
      expect(body.data).toHaveLength(2);
      expect(body.meta.pagination.total).toBe(5);
      expect(body.meta.pagination.offset).toBe(2);
      expect(body.meta.pagination.limit).toBe(2);
    });
  });
});
