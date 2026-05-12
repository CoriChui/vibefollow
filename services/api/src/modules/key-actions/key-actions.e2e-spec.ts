/**
 * KeyActions E2E test suite.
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
import { Prisma } from '@prisma/client';
import { AppModule } from '../../app.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GoogleStrategy } from '../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';

// ── Response-shape types ──────────────────────────────────────────────────────

type KeyActionDto = {
  id: string;
  projectId: string;
  name: string;
  eventNames: string[];
  requiredCount: number;
  weight: number;
  position: number;
  isConversion: boolean;
  createdAt: string;
  updatedAt: string;
};
type KeyActionBody = { data: KeyActionDto };
type KeyActionListBody = { data: KeyActionDto[] };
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

function resetStores() {
  founderStore = new Map();
  projectStore = new Map();
  keyActionStore = new Map();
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

// ── In-memory Founder operations ──────────────────────────────────────────────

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

// ── In-memory Project operations ──────────────────────────────────────────────

function findFirstProject(opts: {
  where: { id: string; founderId: string };
}): Promise<ProjectRow | null> {
  return Promise.resolve(
    Array.from(projectStore.values()).find(
      (p) => p.id === opts.where.id && p.founderId === opts.where.founderId,
    ) ?? null,
  );
}

// ── In-memory KeyAction operations ───────────────────────────────────────────

function createKeyAction(data: {
  projectId: string;
  name: string;
  eventNames: string[];
  requiredCount: number;
  weight: number;
  position: number;
  isConversion: boolean;
}): Promise<KeyActionRow> {
  // Check unique constraint (projectId, name)
  const existing = Array.from(keyActionStore.values()).find(
    (ka) => ka.projectId === data.projectId && ka.name === data.name,
  );
  if (existing) {
    throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed on key_actions', {
      code: 'P2002',
      clientVersion: '6.0.0',
    });
  }

  const row: KeyActionRow = {
    id: nextId(),
    projectId: data.projectId,
    name: data.name,
    eventNames: data.eventNames,
    requiredCount: data.requiredCount,
    weight: data.weight,
    position: data.position,
    isConversion: data.isConversion,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  keyActionStore.set(row.id, row);
  return Promise.resolve(row);
}

function findManyKeyActions(opts: {
  where: { projectId: string };
  orderBy?: Array<{ position?: 'asc' | 'desc' } | { createdAt?: 'asc' | 'desc' }>;
}): Promise<KeyActionRow[]> {
  const results = Array.from(keyActionStore.values()).filter(
    (ka) => ka.projectId === opts.where.projectId,
  );

  if (opts.orderBy) {
    results.sort((a, b) => {
      for (const order of opts.orderBy!) {
        if ('position' in order && order.position) {
          const diff = a.position - b.position;
          if (diff !== 0) return order.position === 'asc' ? diff : -diff;
        }
        if ('createdAt' in order && order.createdAt) {
          const diff = a.createdAt.getTime() - b.createdAt.getTime();
          if (diff !== 0) return order.createdAt === 'asc' ? diff : -diff;
        }
      }
      return 0;
    });
  }

  return Promise.resolve(results);
}

function findFirstKeyAction(opts: {
  where: { id: string; projectId: string };
}): Promise<KeyActionRow | null> {
  return Promise.resolve(
    Array.from(keyActionStore.values()).find(
      (ka) => ka.id === opts.where.id && ka.projectId === opts.where.projectId,
    ) ?? null,
  );
}

function updateManyKeyActions(opts: {
  where: { id: string; projectId: string };
  data: Partial<KeyActionRow>;
}): Promise<{ count: number }> {
  const row = keyActionStore.get(opts.where.id);
  if (!row || row.projectId !== opts.where.projectId) {
    return Promise.resolve({ count: 0 });
  }
  const updated: KeyActionRow = { ...row, ...opts.data, updatedAt: new Date() };
  keyActionStore.set(updated.id, updated);
  return Promise.resolve({ count: 1 });
}

function deleteManyKeyActions(opts: {
  where: { id: string; projectId: string };
}): Promise<{ count: number }> {
  const row = keyActionStore.get(opts.where.id);
  if (!row || row.projectId !== opts.where.projectId) {
    return Promise.resolve({ count: 0 });
  }
  keyActionStore.delete(opts.where.id);
  return Promise.resolve({ count: 1 });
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
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    keyAction: {
      create: jest.fn(
        ({
          data,
        }: {
          data: {
            projectId: string;
            name: string;
            eventNames: string[];
            requiredCount: number;
            weight: number;
            position: number;
            isConversion: boolean;
          };
        }) => createKeyAction(data),
      ),
      findMany: jest.fn(
        (opts: {
          where: { projectId: string };
          orderBy?: Array<{ position?: 'asc' | 'desc' } | { createdAt?: 'asc' | 'desc' }>;
        }) => findManyKeyActions(opts),
      ),
      findFirst: jest.fn((opts: { where: { id: string; projectId: string } }) =>
        findFirstKeyAction(opts),
      ),
      updateMany: jest.fn(
        (opts: { where: { id: string; projectId: string }; data: Partial<KeyActionRow> }) =>
          updateManyKeyActions(opts),
      ),
      deleteMany: jest.fn((opts: { where: { id: string; projectId: string } }) =>
        deleteManyKeyActions(opts),
      ),
    },
    // R36: KeyActionsService.listForProjectWithLastSeen aggregates Event rows
    // grouped by name to compute the Active/Inactive indicator. The e2e suite
    // doesn't seed events, so an empty groupBy result is the realistic shape.
    event: {
      groupBy: jest.fn().mockResolvedValue([]),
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

describe('KeyActions (e2e)', () => {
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

  beforeEach(() => {
    resetStores();

    // Re-wire mocks after store reset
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
    mockPrisma.keyAction.create.mockImplementation(
      ({
        data,
      }: {
        data: {
          projectId: string;
          name: string;
          eventNames: string[];
          requiredCount: number;
          weight: number;
          position: number;
          isConversion: boolean;
        };
      }) => createKeyAction(data),
    );
    mockPrisma.keyAction.findMany.mockImplementation(
      (opts: {
        where: { projectId: string };
        orderBy?: Array<{ position?: 'asc' | 'desc' } | { createdAt?: 'asc' | 'desc' }>;
      }) => findManyKeyActions(opts),
    );
    mockPrisma.keyAction.findFirst.mockImplementation(
      (opts: { where: { id: string; projectId: string } }) => findFirstKeyAction(opts),
    );
    mockPrisma.keyAction.updateMany.mockImplementation(
      (opts: { where: { id: string; projectId: string }; data: Partial<KeyActionRow> }) =>
        updateManyKeyActions(opts),
    );
    mockPrisma.keyAction.deleteMany.mockImplementation(
      (opts: { where: { id: string; projectId: string } }) => deleteManyKeyActions(opts),
    );
  });

  // ── 401 without JWT ───────────────────────────────────────────────────────

  describe('authentication required', () => {
    it('returns 401 on POST without JWT', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const server = app.getHttpServer() as Server;

      await request(server)
        .post(`/api/projects/${project.id}/key-actions`)
        .send({ name: 'A', eventNames: ['ev'] })
        .expect(401);
    });

    it('returns 401 on GET without JWT', async () => {
      const founder = seedFounder({ email: 'f2@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const server = app.getHttpServer() as Server;

      await request(server).get(`/api/projects/${project.id}/key-actions`).expect(401);
    });

    it('returns 401 on PATCH without JWT', async () => {
      const server = app.getHttpServer() as Server;
      const fakeId = '00000000-0000-4000-8000-000000000001';
      const fakeProjectId = '00000000-0000-4000-8000-000000000002';

      await request(server)
        .patch(`/api/projects/${fakeProjectId}/key-actions/${fakeId}`)
        .send({ name: 'Updated' })
        .expect(401);
    });

    it('returns 401 on DELETE without JWT', async () => {
      const server = app.getHttpServer() as Server;
      const fakeId = '00000000-0000-4000-8000-000000000001';
      const fakeProjectId = '00000000-0000-4000-8000-000000000002';

      await request(server)
        .delete(`/api/projects/${fakeProjectId}/key-actions/${fakeId}`)
        .expect(401);
    });
  });

  // ── 404 cross-founder ─────────────────────────────────────────────────────

  describe('cross-founder ownership enforcement', () => {
    it('returns 404 on POST when project belongs to another founder', async () => {
      const founderA = seedFounder({ email: 'founderA@test.com' });
      const founderB = seedFounder({ email: 'founderB@test.com' });
      const projectB = seedProject({ founderId: founderB.id, name: 'B Project', timezone: 'UTC' });
      const tokenA = issueToken(jwtService, founderA.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .post(`/api/projects/${projectB.id}/key-actions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: 'Action', eventNames: ['ev'] })
        .expect(404);

      expect(res.body as ErrorBody).toHaveProperty('errors');
    });

    it('returns 404 on GET when project belongs to another founder', async () => {
      const founderA = seedFounder({ email: 'fa@test.com' });
      const founderB = seedFounder({ email: 'fb@test.com' });
      const projectB = seedProject({ founderId: founderB.id, name: 'B', timezone: 'UTC' });
      const tokenA = issueToken(jwtService, founderA.id);
      const server = app.getHttpServer() as Server;

      await request(server)
        .get(`/api/projects/${projectB.id}/key-actions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(404);
    });

    it('returns 404 on GET /:id when project belongs to another founder', async () => {
      const founderA = seedFounder({ email: 'fa2@test.com' });
      const founderB = seedFounder({ email: 'fb2@test.com' });
      const projectB = seedProject({ founderId: founderB.id, name: 'B2', timezone: 'UTC' });
      const tokenA = issueToken(jwtService, founderA.id);
      const server = app.getHttpServer() as Server;
      const fakeId = '00000000-0000-4000-8000-000000000099';

      await request(server)
        .get(`/api/projects/${projectB.id}/key-actions/${fakeId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(404);
    });

    it('returns 404 on PATCH when project belongs to another founder', async () => {
      const founderA = seedFounder({ email: 'fa3@test.com' });
      const founderB = seedFounder({ email: 'fb3@test.com' });
      const projectB = seedProject({ founderId: founderB.id, name: 'B3', timezone: 'UTC' });
      const tokenA = issueToken(jwtService, founderA.id);
      const server = app.getHttpServer() as Server;
      const fakeId = '00000000-0000-4000-8000-000000000099';

      await request(server)
        .patch(`/api/projects/${projectB.id}/key-actions/${fakeId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: 'X' })
        .expect(404);
    });

    it('returns 404 on DELETE when project belongs to another founder', async () => {
      const founderA = seedFounder({ email: 'fa4@test.com' });
      const founderB = seedFounder({ email: 'fb4@test.com' });
      const projectB = seedProject({ founderId: founderB.id, name: 'B4', timezone: 'UTC' });
      const tokenA = issueToken(jwtService, founderA.id);
      const server = app.getHttpServer() as Server;
      const fakeId = '00000000-0000-4000-8000-000000000099';

      await request(server)
        .delete(`/api/projects/${projectB.id}/key-actions/${fakeId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(404);
    });
  });

  // ── POST /api/projects/:projectId/key-actions ─────────────────────────────

  describe('POST /api/projects/:projectId/key-actions', () => {
    it('returns 201 with envelope and applies defaults', async () => {
      const founder = seedFounder({ email: 'creator@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .post(`/api/projects/${project.id}/key-actions`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Signup Action', eventNames: ['signed_up'] })
        .expect(201);

      const body = res.body as KeyActionBody;
      expect(body).toHaveProperty('data');
      const data = body.data;
      expect(data).toHaveProperty('id');
      expect(data).toHaveProperty('name', 'Signup Action');
      expect(data).toHaveProperty('eventNames', ['signed_up']);
      expect(data).toHaveProperty('requiredCount', 1);
      expect(data).toHaveProperty('weight', 1);
      expect(data).toHaveProperty('position', 0);
      expect(data).toHaveProperty('isConversion', false);
    });

    it('returns 400 when eventNames is empty array', async () => {
      const founder = seedFounder({ email: 'bad@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      await request(server)
        .post(`/api/projects/${project.id}/key-actions`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Action', eventNames: [] })
        .expect(400);
    });

    it('returns 409 on duplicate name within same project with error envelope', async () => {
      const founder = seedFounder({ email: 'dup@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      // First creation succeeds
      await request(server)
        .post(`/api/projects/${project.id}/key-actions`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Duplicate Action', eventNames: ['ev'] })
        .expect(201);

      // Second with same name should be 409
      const res = await request(server)
        .post(`/api/projects/${project.id}/key-actions`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Duplicate Action', eventNames: ['ev2'] })
        .expect(409);

      const body = res.body as ErrorBody;
      expect(body).toHaveProperty('errors');
      expect(body.errors[0]).toHaveProperty('code', 'key_action_name_taken');
    });

    it('allows the same name across DIFFERENT projects', async () => {
      const founderA = seedFounder({ email: 'fA@test.com' });
      const founderB = seedFounder({ email: 'fB@test.com' });
      const projectA = seedProject({ founderId: founderA.id, name: 'PA', timezone: 'UTC' });
      const projectB = seedProject({ founderId: founderB.id, name: 'PB', timezone: 'UTC' });
      const tokenA = issueToken(jwtService, founderA.id);
      const tokenB = issueToken(jwtService, founderB.id);
      const server = app.getHttpServer() as Server;

      await request(server)
        .post(`/api/projects/${projectA.id}/key-actions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: 'Shared Name', eventNames: ['ev'] })
        .expect(201);

      await request(server)
        .post(`/api/projects/${projectB.id}/key-actions`)
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ name: 'Shared Name', eventNames: ['ev'] })
        .expect(201);
    });
  });

  // ── GET /api/projects/:projectId/key-actions ──────────────────────────────

  describe('GET /api/projects/:projectId/key-actions', () => {
    it('returns 200 with ordered list (position asc)', async () => {
      const founder = seedFounder({ email: 'lister@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      // Seed two key actions with different positions
      const row2 = {
        id: nextId(),
        projectId: project.id,
        name: 'Second',
        eventNames: ['ev2'],
        requiredCount: 1,
        weight: 1,
        position: 2,
        isConversion: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const row1 = {
        id: nextId(),
        projectId: project.id,
        name: 'First',
        eventNames: ['ev1'],
        requiredCount: 1,
        weight: 1,
        position: 1,
        isConversion: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      keyActionStore.set(row2.id, row2);
      keyActionStore.set(row1.id, row1);

      const res = await request(server)
        .get(`/api/projects/${project.id}/key-actions`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as KeyActionListBody;
      expect(body).toHaveProperty('data');
      expect(Array.isArray(body.data)).toBe(true);
      expect(body.data).toHaveLength(2);
      // Should be ordered by position asc
      expect(body.data[0].position).toBeLessThanOrEqual(body.data[1].position);
      expect(body.data[0].name).toBe('First');
      expect(body.data[1].name).toBe('Second');
    });
  });

  // ── GET /api/projects/:projectId/key-actions/:id ──────────────────────────

  describe('GET /api/projects/:projectId/key-actions/:id', () => {
    it('returns 200 with envelope', async () => {
      const founder = seedFounder({ email: 'getter@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const row: KeyActionRow = {
        id: nextId(),
        projectId: project.id,
        name: 'My Action',
        eventNames: ['ev'],
        requiredCount: 1,
        weight: 1,
        position: 0,
        isConversion: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      keyActionStore.set(row.id, row);

      const res = await request(server)
        .get(`/api/projects/${project.id}/key-actions/${row.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as KeyActionBody;
      expect(body).toHaveProperty('data');
      expect(body.data).toHaveProperty('id', row.id);
      expect(body.data).toHaveProperty('name', 'My Action');
    });

    it('returns 404 with envelope when not found', async () => {
      const founder = seedFounder({ email: 'getter2@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;
      const nonExistentId = '00000000-0000-4000-8000-000000000099';

      const res = await request(server)
        .get(`/api/projects/${project.id}/key-actions/${nonExistentId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);

      const body = res.body as ErrorBody;
      expect(body).toHaveProperty('errors');
      expect(body.errors[0]).toHaveProperty('code', 'key_action_not_found');
    });
  });

  // ── PATCH /api/projects/:projectId/key-actions/:id ────────────────────────

  describe('PATCH /api/projects/:projectId/key-actions/:id', () => {
    it('returns 200 with envelope and partial fields updated', async () => {
      const founder = seedFounder({ email: 'patcher@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const row: KeyActionRow = {
        id: nextId(),
        projectId: project.id,
        name: 'Original Name',
        eventNames: ['ev'],
        requiredCount: 1,
        weight: 1,
        position: 0,
        isConversion: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      keyActionStore.set(row.id, row);

      const res = await request(server)
        .patch(`/api/projects/${project.id}/key-actions/${row.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Updated Name', weight: 3 })
        .expect(200);

      const body = res.body as KeyActionBody;
      expect(body).toHaveProperty('data');
      expect(body.data).toHaveProperty('name', 'Updated Name');
      expect(body.data).toHaveProperty('weight', 3);
    });
  });

  // ── DELETE /api/projects/:projectId/key-actions/:id ──────────────────────

  describe('DELETE /api/projects/:projectId/key-actions/:id', () => {
    it('returns 204 on success', async () => {
      const founder = seedFounder({ email: 'deleter@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const row: KeyActionRow = {
        id: nextId(),
        projectId: project.id,
        name: 'To Delete',
        eventNames: ['ev'],
        requiredCount: 1,
        weight: 1,
        position: 0,
        isConversion: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      keyActionStore.set(row.id, row);

      await request(server)
        .delete(`/api/projects/${project.id}/key-actions/${row.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(204);
    });

    it('subsequent GET /:id returns 404 after delete', async () => {
      const founder = seedFounder({ email: 'deleter2@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const row: KeyActionRow = {
        id: nextId(),
        projectId: project.id,
        name: 'To Delete 2',
        eventNames: ['ev'],
        requiredCount: 1,
        weight: 1,
        position: 0,
        isConversion: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      keyActionStore.set(row.id, row);

      await request(server)
        .delete(`/api/projects/${project.id}/key-actions/${row.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(204);

      const res = await request(server)
        .get(`/api/projects/${project.id}/key-actions/${row.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);

      const body = res.body as ErrorBody;
      expect(body).toHaveProperty('errors');
      expect(body.errors[0]).toHaveProperty('code', 'key_action_not_found');
    });
  });
});
