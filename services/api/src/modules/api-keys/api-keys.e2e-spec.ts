/**
 * ApiKeys E2E test suite.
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
import { ApiKeyStatus } from '@prisma/client';
import { AppModule } from '../../app.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GoogleStrategy } from '../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';

// ── Response-shape types ──────────────────────────────────────────────────────

type ApiKeyDto = {
  id: string;
  plaintext?: string;
  last4: string;
  name: string;
  createdAt: string;
  status: string;
  revokedAt?: string | null;
};
type ApiKeyBody = { data: ApiKeyDto };
type ApiKeyListBody = { data: ApiKeyDto[] };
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

interface ApiKeyRow {
  id: string;
  projectId: string;
  name: string;
  keyHash: string;
  last4: string;
  status: ApiKeyStatus;
  keyType: string;
  scopes: string[];
  lastUsedAt: Date | null;
  createdAt: Date;
  revokedAt: Date | null;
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
let apiKeyStore: Map<string, ApiKeyRow>;

function resetStores() {
  founderStore = new Map();
  projectStore = new Map();
  apiKeyStore = new Map();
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

// ── In-memory ApiKey operations ───────────────────────────────────────────────

function createApiKey(data: {
  projectId: string;
  name: string;
  keyHash: string;
  last4: string;
  keyType?: string;
  scopes?: string[];
}): Promise<ApiKeyRow> {
  const row: ApiKeyRow = {
    id: nextId(),
    projectId: data.projectId,
    name: data.name,
    keyHash: data.keyHash,
    last4: data.last4,
    status: ApiKeyStatus.active,
    keyType: data.keyType ?? 'ingest',
    scopes: data.scopes ?? ['ingest:write'],
    lastUsedAt: null,
    createdAt: new Date(),
    revokedAt: null,
  };
  apiKeyStore.set(row.id, row);
  return Promise.resolve(row);
}

function findManyApiKeys(opts: {
  where: { projectId: string; keyType?: string };
  orderBy?: { createdAt: 'asc' | 'desc' };
  select?: Record<string, boolean>;
}): Promise<Partial<ApiKeyRow>[]> {
  let results = Array.from(apiKeyStore.values()).filter(
    (k) => k.projectId === opts.where.projectId,
  );
  if (opts.where.keyType !== undefined) {
    results = results.filter((k) => k.keyType === opts.where.keyType);
  }
  if (opts.orderBy?.createdAt === 'desc') {
    results.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }
  if (opts.select) {
    return Promise.resolve(
      results.map((row) => {
        const out: Partial<ApiKeyRow> = {};
        for (const [key, included] of Object.entries(opts.select!)) {
          if (included)
            (out as Record<string, unknown>)[key] = (row as unknown as Record<string, unknown>)[
              key
            ];
        }
        return out;
      }),
    );
  }
  return Promise.resolve(results);
}

function updateManyApiKeys(opts: {
  where: { id?: string; projectId?: string; OR?: unknown[] };
  data: Partial<ApiKeyRow>;
}): Promise<{ count: number }> {
  if (opts.where.id !== undefined && opts.where.projectId !== undefined) {
    const row = apiKeyStore.get(opts.where.id);
    if (!row || row.projectId !== opts.where.projectId) {
      return Promise.resolve({ count: 0 });
    }
    const updated: ApiKeyRow = { ...row, ...opts.data };
    apiKeyStore.set(updated.id, updated);
    return Promise.resolve({ count: 1 });
  }
  if (opts.where.id !== undefined) {
    const row = apiKeyStore.get(opts.where.id);
    if (!row) return Promise.resolve({ count: 0 });
    const updated: ApiKeyRow = { ...row, ...opts.data };
    apiKeyStore.set(updated.id, updated);
    return Promise.resolve({ count: 1 });
  }
  return Promise.resolve({ count: 0 });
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
      create: jest.fn(
        ({
          data,
        }: {
          data: {
            projectId: string;
            name: string;
            keyHash: string;
            last4: string;
            keyType?: string;
            scopes?: string[];
          };
        }) => createApiKey(data),
      ),
      findMany: jest.fn(
        (opts: {
          where: { projectId: string; keyType?: string };
          orderBy?: { createdAt: 'asc' | 'desc' };
          select?: Record<string, boolean>;
        }) => findManyApiKeys(opts),
      ),
      findUnique: jest.fn(),
      updateMany: jest.fn(
        (opts: {
          where: { id?: string; projectId?: string; OR?: unknown[] };
          data: Partial<ApiKeyRow>;
        }) => updateManyApiKeys(opts),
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

describe('ApiKeys (e2e)', () => {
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
    mockPrisma.apiKey.create.mockImplementation(
      ({
        data,
      }: {
        data: {
          projectId: string;
          name: string;
          keyHash: string;
          last4: string;
          keyType?: string;
          scopes?: string[];
        };
      }) => createApiKey(data),
    );
    mockPrisma.apiKey.findMany.mockImplementation(
      (opts: {
        where: { projectId: string; keyType?: string };
        orderBy?: { createdAt: 'asc' | 'desc' };
        select?: Record<string, boolean>;
      }) => findManyApiKeys(opts),
    );
    mockPrisma.apiKey.updateMany.mockImplementation(
      (opts: {
        where: { id?: string; projectId?: string; OR?: unknown[] };
        data: Partial<ApiKeyRow>;
      }) => updateManyApiKeys(opts),
    );
  });

  // ── POST /api/projects/:projectId/api-keys ────────────────────────────────

  describe('POST /api/projects/:projectId/api-keys', () => {
    it('returns 401 without JWT', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const server = app.getHttpServer() as Server;

      await request(server)
        .post(`/api/projects/${project.id}/api-keys`)
        .send({ name: 'My Key' })
        .expect(401);
    });

    it('returns 404 when projectId belongs to another founder', async () => {
      const founderA = seedFounder({ email: 'founderA@test.com' });
      const founderB = seedFounder({ email: 'founderB@test.com' });
      const projectB = seedProject({ founderId: founderB.id, name: 'B Project', timezone: 'UTC' });

      const tokenA = issueToken(jwtService, founderA.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .post(`/api/projects/${projectB.id}/api-keys`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: 'My Key' })
        .expect(404);

      expect(res.body as ErrorBody).toHaveProperty('errors');
    });

    it('returns 201 with envelope { data: { id, plaintext, last4, name, createdAt, status } }', async () => {
      const founder = seedFounder({ email: 'creator@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'My Project', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .post(`/api/projects/${project.id}/api-keys`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Production Key' })
        .expect(201);

      const body = res.body as ApiKeyBody;
      expect(body).toHaveProperty('data');
      const data = body.data;
      expect(data).toHaveProperty('id');
      expect(data).toHaveProperty('plaintext');
      expect(data).toHaveProperty('last4');
      expect(data).toHaveProperty('name', 'Production Key');
      expect(data).toHaveProperty('createdAt');
      expect(data).toHaveProperty('status', 'active');

      // Plaintext must be exactly 35 chars and start with sk_
      expect(data.plaintext).toMatch(/^sk_/);
      expect(data.plaintext).toHaveLength(35);

      // last4 must be the last 4 chars of plaintext
      expect(data.last4).toBe(data.plaintext!.slice(-4));
    });
  });

  // ── GET /api/projects/:projectId/api-keys ─────────────────────────────────

  describe('GET /api/projects/:projectId/api-keys', () => {
    it('returns 200 with envelope { data: [...] }', async () => {
      const founder = seedFounder({ email: 'lister@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      // Pre-seed an api key by issuing via the store
      await createApiKey({
        projectId: project.id,
        name: 'Existing Key',
        keyHash: 'fake-hash-1',
        last4: 'abcd',
      });

      const res = await request(server)
        .get(`/api/projects/${project.id}/api-keys`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as ApiKeyListBody;
      expect(body).toHaveProperty('data');
      expect(Array.isArray(body.data)).toBe(true);
      expect(body.data).toHaveLength(1);
    });

    it('response rows do NOT contain keyHash field', async () => {
      const founder = seedFounder({ email: 'secure@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      await createApiKey({
        projectId: project.id,
        name: 'Key',
        keyHash: 'secret-hash-value',
        last4: 'xyz1',
      });

      const res = await request(server)
        .get(`/api/projects/${project.id}/api-keys`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as ApiKeyListBody;
      for (const row of body.data) {
        expect(row).not.toHaveProperty('keyHash');
      }
    });
  });

  // ── DELETE /api/projects/:projectId/api-keys/:id ──────────────────────────

  describe('DELETE /api/projects/:projectId/api-keys/:id', () => {
    it('returns 204 on success', async () => {
      const founder = seedFounder({ email: 'revoker@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const apiKey = await createApiKey({
        projectId: project.id,
        name: 'Key to revoke',
        keyHash: 'hash-revoke',
        last4: 'revo',
      });

      await request(server)
        .delete(`/api/projects/${project.id}/api-keys/${apiKey.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(204);
    });

    it('returns 404 when apiKeyId belongs to a different project', async () => {
      const founder = seedFounder({ email: 'owner@test.com' });
      const projectA = seedProject({ founderId: founder.id, name: 'Project A', timezone: 'UTC' });
      const projectB = seedProject({ founderId: founder.id, name: 'Project B', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      // Create API key under projectB
      const apiKey = await createApiKey({
        projectId: projectB.id,
        name: 'Key for B',
        keyHash: 'hash-b',
        last4: 'keyb',
      });

      // Try to revoke it via projectA's route
      await request(server)
        .delete(`/api/projects/${projectA.id}/api-keys/${apiKey.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });
  });
});
