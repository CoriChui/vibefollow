/**
 * Projects E2E test suite.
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

// ── Founder store ─────────────────────────────────────────────────────────────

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

// ── Project store ─────────────────────────────────────────────────────────────

interface ProjectRow {
  id: string;
  founderId: string;
  name: string;
  timezone: string;
  status: 'active' | 'paused_bounce' | 'paused_spam' | 'paused_manual';
  createdAt: Date;
  updatedAt: Date;
}

let idCounter = 0;
function nextId() {
  // Generate a UUID-like string that passes ParseUUIDPipe v4 validation
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const founderStore = new Map<string, FounderRow>();
const projectStore = new Map<string, ProjectRow>();

function resetStores() {
  founderStore.clear();
  projectStore.clear();
  idCounter = 0;
}

// ── Founder helpers ───────────────────────────────────────────────────────────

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

async function findFounder(where: { id?: string; email?: string; googleSub?: string }) {
  for (const row of founderStore.values()) {
    if (where.id && row.id === where.id) return row;
    if (where.email && row.email.toLowerCase() === where.email.toLowerCase()) return row;
    if (where.googleSub !== undefined && row.googleSub === where.googleSub) return row;
  }
  return null;
}

// ── Project helpers ───────────────────────────────────────────────────────────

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

async function createProject(data: {
  founderId: string;
  name: string;
  timezone: string;
}): Promise<ProjectRow> {
  return seedProject(data);
}

async function findManyProjects(opts: {
  where: { founderId: string };
  skip?: number;
  take?: number;
  orderBy?: { createdAt: 'asc' | 'desc' };
}): Promise<ProjectRow[]> {
  let results = Array.from(projectStore.values()).filter(
    (p) => p.founderId === opts.where.founderId,
  );
  if (opts.orderBy?.createdAt === 'asc') {
    results.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }
  const skip = opts.skip ?? 0;
  const take = opts.take ?? results.length;
  return results.slice(skip, skip + take);
}

async function countProjects(opts: { where: { founderId: string } }): Promise<number> {
  return Array.from(projectStore.values()).filter((p) => p.founderId === opts.where.founderId)
    .length;
}

async function findFirstProject(opts: {
  where: { id: string; founderId: string };
}): Promise<ProjectRow | null> {
  return (
    Array.from(projectStore.values()).find(
      (p) => p.id === opts.where.id && p.founderId === opts.where.founderId,
    ) ?? null
  );
}

// ── Mock Prisma factory ───────────────────────────────────────────────────────

function makeMockPrisma() {
  return {
    founder: {
      findUnique: jest.fn(
        async ({ where }: { where: { id?: string; email?: string; googleSub?: string } }) =>
          findFounder(where),
      ),
      create: jest.fn(async ({ data }: { data: Partial<FounderRow> }) => {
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
        return row;
      }),
      update: jest.fn(
        async ({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) => {
          const existing = founderStore.get(where.id);
          if (!existing) throw new Error(`Founder ${where.id} not found`);
          const updated: FounderRow = { ...existing, ...data, updatedAt: new Date() };
          founderStore.set(where.id, updated);
          return updated;
        },
      ),
    },
    project: {
      create: jest.fn(async ({ data }: { data: { founderId: string; name: string; timezone: string } }) =>
        createProject(data),
      ),
      findMany: jest.fn(
        async (opts: {
          where: { founderId: string };
          skip?: number;
          take?: number;
          orderBy?: { createdAt: 'asc' | 'desc' };
        }) => findManyProjects(opts),
      ),
      count: jest.fn(async (opts: { where: { founderId: string } }) => countProjects(opts)),
      findFirst: jest.fn(
        async (opts: { where: { id: string; founderId: string } }) => findFirstProject(opts),
      ),
    },
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),
  };
}

// ── Mock GoogleStrategy (same pattern as auth.e2e-spec.ts) ───────────────────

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

describe('Projects (e2e)', () => {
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
    // Re-wire mock implementations after store reset
    mockPrisma.founder.findUnique.mockImplementation(
      async ({ where }: { where: { id?: string; email?: string; googleSub?: string } }) =>
        findFounder(where),
    );
    mockPrisma.founder.create.mockImplementation(
      async ({ data }: { data: Partial<FounderRow> }) => {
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
        return row;
      },
    );
    mockPrisma.founder.update.mockImplementation(
      async ({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) => {
        const existing = founderStore.get(where.id);
        if (!existing) throw new Error(`Founder ${where.id} not found`);
        const updated: FounderRow = { ...existing, ...data, updatedAt: new Date() };
        founderStore.set(where.id, updated);
        return updated;
      },
    );
    mockPrisma.project.create.mockImplementation(
      async ({ data }: { data: { founderId: string; name: string; timezone: string } }) =>
        createProject(data),
    );
    mockPrisma.project.findMany.mockImplementation(
      async (opts: {
        where: { founderId: string };
        skip?: number;
        take?: number;
        orderBy?: { createdAt: 'asc' | 'desc' };
      }) => findManyProjects(opts),
    );
    mockPrisma.project.count.mockImplementation(
      async (opts: { where: { founderId: string } }) => countProjects(opts),
    );
    mockPrisma.project.findFirst.mockImplementation(
      async (opts: { where: { id: string; founderId: string } }) => findFirstProject(opts),
    );
  });

  // ── POST /api/projects ────────────────────────────────────────────────────

  describe('POST /api/projects', () => {
    it('returns 201 with envelope {data: project} for valid JWT', async () => {
      const founder = seedFounder({ email: 'founder@test.com' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .post('/api/projects')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'My Project', timezone: 'America/New_York' })
        .expect(201);

      expect(res.body).toHaveProperty('data');
      const data = res.body.data as Record<string, unknown>;
      expect(data).toHaveProperty('id');
      expect(data).toHaveProperty('name', 'My Project');
      expect(data).toHaveProperty('timezone', 'America/New_York');
      expect(data).toHaveProperty('status', 'active');
      expect(data).toHaveProperty('founderId', founder.id);
      expect(data).toHaveProperty('createdAt');
      expect(data).toHaveProperty('updatedAt');
    });

    it('returns 401 without JWT', async () => {
      const server = app.getHttpServer() as Server;
      await request(server)
        .post('/api/projects')
        .send({ name: 'My Project', timezone: 'UTC' })
        .expect(401);
    });

    it('returns 400 with error envelope for invalid timezone', async () => {
      const founder = seedFounder({ email: 'founder2@test.com' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .post('/api/projects')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'My Project', timezone: 'Not/A/Zone' })
        .expect(400);

      expect(res.body).toHaveProperty('errors');
      expect(Array.isArray(res.body.errors)).toBe(true);
    });

    it('returns 400 for missing name (empty string)', async () => {
      const founder = seedFounder({ email: 'founder3@test.com' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .post('/api/projects')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: '', timezone: 'UTC' })
        .expect(400);

      expect(res.body).toHaveProperty('errors');
    });
  });

  // ── GET /api/projects ─────────────────────────────────────────────────────

  describe('GET /api/projects', () => {
    it('returns 200 with envelope {data, meta:{pagination}} for valid JWT', async () => {
      const founder = seedFounder({ email: 'lister@test.com' });
      const token = issueToken(jwtService, founder.id);
      seedProject({ founderId: founder.id, name: 'P1', timezone: 'UTC' });
      seedProject({ founderId: founder.id, name: 'P2', timezone: 'UTC' });
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get('/api/projects')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(res.body).toHaveProperty('data');
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data).toHaveLength(2);
      expect(res.body).toHaveProperty('meta');
      const meta = res.body.meta as { pagination: { total: number; offset: number; limit: number } };
      expect(meta.pagination).toMatchObject({ total: 2, offset: 0, limit: 20 });
    });

    it('returns only the caller projects (two founders, two projects each)', async () => {
      const founderA = seedFounder({ email: 'founderA@test.com' });
      const founderB = seedFounder({ email: 'founderB@test.com' });

      seedProject({ founderId: founderA.id, name: 'A1', timezone: 'UTC' });
      seedProject({ founderId: founderA.id, name: 'A2', timezone: 'UTC' });
      seedProject({ founderId: founderB.id, name: 'B1', timezone: 'UTC' });
      seedProject({ founderId: founderB.id, name: 'B2', timezone: 'UTC' });

      const tokenA = issueToken(jwtService, founderA.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get('/api/projects')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);

      expect(res.body.data).toHaveLength(2);
      const names = (res.body.data as Array<{ name: string }>).map((p) => p.name);
      expect(names).toContain('A1');
      expect(names).toContain('A2');
      expect(names).not.toContain('B1');
      expect(names).not.toContain('B2');
      const meta = res.body.meta as { pagination: { total: number } };
      expect(meta.pagination.total).toBe(2);
    });

    it('returns 401 without JWT', async () => {
      const server = app.getHttpServer() as Server;
      await request(server).get('/api/projects').expect(401);
    });
  });

  // ── GET /api/projects/:id ─────────────────────────────────────────────────

  describe('GET /api/projects/:id', () => {
    it('returns 200 with {data: project} when project is owned by caller', async () => {
      const founder = seedFounder({ email: 'owner@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'Owned', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${project.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(res.body).toHaveProperty('data');
      const data = res.body.data as Record<string, unknown>;
      expect(data).toHaveProperty('id', project.id);
      expect(data).toHaveProperty('name', 'Owned');
    });

    it('returns 404 (not 401/403) when project belongs to another founder', async () => {
      const founderA = seedFounder({ email: 'ownerA@test.com' });
      const founderB = seedFounder({ email: 'ownerB@test.com' });
      const projectB = seedProject({ founderId: founderB.id, name: 'B Project', timezone: 'UTC' });

      const tokenA = issueToken(jwtService, founderA.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${projectB.id}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(404);

      expect(res.body).toHaveProperty('errors');
    });

    it('returns 400 for malformed UUID (ParseUUIDPipe)', async () => {
      const founder = seedFounder({ email: 'pipe@test.com' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      await request(server)
        .get('/api/projects/not-a-uuid')
        .set('Authorization', `Bearer ${token}`)
        .expect(400);
    });

    it('returns 401 without JWT', async () => {
      const founder = seedFounder({ email: 'noauth@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const server = app.getHttpServer() as Server;

      await request(server).get(`/api/projects/${project.id}`).expect(401);
    });
  });
});
