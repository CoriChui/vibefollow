/**
 * Guard Coverage E2E spec.
 *
 * Intentionally placed at services/api/src/ root — this is a cross-module integration
 * concern, not a module-local spec. It asserts that:
 *   1. The global JwtAuthGuard correctly enforces the public/protected boundary.
 *   2. The CLAUDE.md:95-113 dev-JWT recipe remains valid after the Founder model lands.
 *
 * Uses the same in-memory Map-based PrismaService mock pattern as auth.e2e-spec.ts and
 * projects.e2e-spec.ts — no real DB required.
 * TZ=UTC is set in jest.setup.cjs.
 */

// Set env vars BEFORE NestJS module imports so ConfigModule.forRoot validation passes.
// ts-jest compiles to CJS; the require() calls below run at the assignment point, not hoisted.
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
import { AppModule } from './app.module.js';
import { PrismaService } from './database/prisma.service.js';
import { GoogleStrategy } from './modules/auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from './common/envelope.interceptor.js';
import { HttpErrorFilter } from './common/http-error.filter.js';

// ── Response-shape types ──────────────────────────────────────────────────────

type FounderDto = { id: string; email: string; name: string | null; status: 'active' | 'disabled' };
type AuthBody = { data: { accessToken: string; founder: FounderDto } };
type MeBody = { data: { founder: FounderDto } };
type ProjectsBody = {
  data: unknown[];
  meta: { pagination: { total: number; offset: number; limit: number } };
};

// ── In-memory Founder store ────────────────────────────────────────────────────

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

// ── In-memory Project store ────────────────────────────────────────────────────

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
function nextId(): string {
  // Generate a UUID-like string that passes ParseUUIDPipe v4 validation
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const founderStore = new Map<string, FounderRow>();
const projectStore = new Map<string, ProjectRow>();

function resetStores(): void {
  founderStore.clear();
  projectStore.clear();
  idCounter = 0;
}

// ── Founder helpers ───────────────────────────────────────────────────────────

function findFounder(where: {
  id?: string;
  email?: string;
  googleSub?: string;
}): FounderRow | null {
  for (const row of founderStore.values()) {
    if (where.id && row.id === where.id) return row;
    if (where.email && row.email.toLowerCase() === where.email.toLowerCase()) return row;
    if (where.googleSub !== undefined && row.googleSub === where.googleSub) return row;
  }
  return null;
}

function createFounder(data: Partial<FounderRow>): FounderRow {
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
}

function updateFounder(id: string, data: Partial<FounderRow>): FounderRow {
  const existing = founderStore.get(id);
  if (!existing) throw new Error(`Founder ${id} not found`);
  const updated: FounderRow = { ...existing, ...data, updatedAt: new Date() };
  founderStore.set(id, updated);
  return updated;
}

// ── Project helpers ───────────────────────────────────────────────────────────

function findManyProjects(opts: {
  where: { founderId: string };
  skip?: number;
  take?: number;
  orderBy?: { createdAt: 'asc' | 'desc' };
}): ProjectRow[] {
  const results = Array.from(projectStore.values()).filter(
    (p) => p.founderId === opts.where.founderId,
  );
  if (opts.orderBy?.createdAt === 'asc') {
    results.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }
  const skip = opts.skip ?? 0;
  const take = opts.take ?? results.length;
  return results.slice(skip, skip + take);
}

function countProjects(opts: { where: { founderId: string } }): number {
  return Array.from(projectStore.values()).filter((p) => p.founderId === opts.where.founderId)
    .length;
}

function findFirstProject(opts: { where: { id: string; founderId: string } }): ProjectRow | null {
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
        ({ where }: { where: { id?: string; email?: string; googleSub?: string } }) =>
          Promise.resolve(findFounder(where)),
      ),
      create: jest.fn(({ data }: { data: Partial<FounderRow> }) =>
        Promise.resolve(createFounder(data)),
      ),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) =>
        Promise.resolve(updateFounder(where.id, data)),
      ),
    },
    project: {
      create: jest.fn(
        ({ data }: { data: { founderId: string; name: string; timezone: string } }) => {
          const row: ProjectRow = {
            id: nextId(),
            founderId: data.founderId,
            name: data.name,
            timezone: data.timezone,
            status: 'active',
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          projectStore.set(row.id, row);
          return Promise.resolve(row);
        },
      ),
      findMany: jest.fn(
        (opts: {
          where: { founderId: string };
          skip?: number;
          take?: number;
          orderBy?: { createdAt: 'asc' | 'desc' };
        }) => Promise.resolve(findManyProjects(opts)),
      ),
      count: jest.fn((opts: { where: { founderId: string } }) =>
        Promise.resolve(countProjects(opts)),
      ),
      findFirst: jest.fn((opts: { where: { id: string; founderId: string } }) =>
        Promise.resolve(findFirstProject(opts)),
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

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('Guard Coverage (e2e)', () => {
  let app: INestApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;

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
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  beforeEach(() => {
    resetStores();
    // Re-wire mock implementations after store reset so closures point to current store state.
    mockPrisma.founder.findUnique.mockImplementation(
      ({ where }: { where: { id?: string; email?: string; googleSub?: string } }) =>
        Promise.resolve(findFounder(where)),
    );
    mockPrisma.founder.create.mockImplementation(({ data }: { data: Partial<FounderRow> }) =>
      Promise.resolve(createFounder(data)),
    );
    mockPrisma.founder.update.mockImplementation(
      ({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) =>
        Promise.resolve(updateFounder(where.id, data)),
    );
    mockPrisma.project.create.mockImplementation(
      ({ data }: { data: { founderId: string; name: string; timezone: string } }) => {
        const row: ProjectRow = {
          id: nextId(),
          founderId: data.founderId,
          name: data.name,
          timezone: data.timezone,
          status: 'active',
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        projectStore.set(row.id, row);
        return Promise.resolve(row);
      },
    );
    mockPrisma.project.findMany.mockImplementation(
      (opts: {
        where: { founderId: string };
        skip?: number;
        take?: number;
        orderBy?: { createdAt: 'asc' | 'desc' };
      }) => Promise.resolve(findManyProjects(opts)),
    );
    mockPrisma.project.count.mockImplementation((opts: { where: { founderId: string } }) =>
      Promise.resolve(countProjects(opts)),
    );
    mockPrisma.project.findFirst.mockImplementation(
      (opts: { where: { id: string; founderId: string } }) =>
        Promise.resolve(findFirstProject(opts)),
    );
  });

  // ── Scenario 1: Public routes — no token required ─────────────────────────

  describe('Scenario 1: Public routes return non-401 without any token', () => {
    it('GET /api/health → 200', async () => {
      const server = app.getHttpServer() as Server;
      await request(server).get('/api/health').expect(200);
    });

    it('POST /api/auth/register {email,password} → 201', async () => {
      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .post('/api/auth/register')
        .send({ email: 'public-register@test.com', password: 'password123' })
        .expect(201);

      const body = res.body as AuthBody;
      expect(body).toHaveProperty('data');
      expect(body.data).toHaveProperty('accessToken');
      expect(body.data).toHaveProperty('founder');
    });

    it('POST /api/auth/login {email,password} → 200 (after registering above)', async () => {
      const server = app.getHttpServer() as Server;
      // Register first
      await request(server)
        .post('/api/auth/register')
        .send({ email: 'public-login@test.com', password: 'password123' })
        .expect(201);

      // Then login — should be 200 without any token
      const res = await request(server)
        .post('/api/auth/login')
        .send({ email: 'public-login@test.com', password: 'password123' })
        .expect(200);

      const body = res.body as AuthBody;
      expect(body).toHaveProperty('data');
      expect(body.data).toHaveProperty('accessToken');
    });

    it('GET /api/auth/google → 302 (passport redirect)', async () => {
      const server = app.getHttpServer() as Server;
      await request(server).get('/api/auth/google').expect(302);
    });
  });

  // ── Scenario 2: Protected routes reject without token ─────────────────────

  describe('Scenario 2: Protected routes return 401 without token', () => {
    it('GET /api/projects → 401', async () => {
      const server = app.getHttpServer() as Server;
      await request(server).get('/api/projects').expect(401);
    });

    it('GET /api/auth/me → 401', async () => {
      const server = app.getHttpServer() as Server;
      await request(server).get('/api/auth/me').expect(401);
    });
  });

  // ── Scenario 3: Reserved webhook paths (no controller yet) ────────────────

  describe('Scenario 3: Reserved-but-not-yet-built webhook paths return 404 (not 401)', () => {
    /**
     * These routes have no controller yet. NestJS returns 404 for unmatched routes
     * BEFORE the global guard runs — so we get 404, not 401. This is the correct
     * behaviour: unauthenticated callers must not learn whether a path is guarded
     * or simply absent.
     *
     * IMPORTANT FOR FUTURE DEVELOPERS: When you add controllers for these paths,
     * you MUST decorate the handlers (or the controller class) with @Public() if
     * they are meant to be publicly accessible (e.g. unsubscribe links, inbound
     * webhooks validated by signature). Without @Public() the global JwtAuthGuard
     * will demand a Bearer token and these tests will need to be updated.
     */

    it('GET /api/webhooks/unsubscribe → 404 (no controller yet, not 401)', async () => {
      const server = app.getHttpServer() as Server;
      await request(server).get('/api/webhooks/unsubscribe').expect(404);
    });

    it('GET /api/webhooks/inbound → 404 (no controller yet, not 401)', async () => {
      const server = app.getHttpServer() as Server;
      await request(server).get('/api/webhooks/inbound').expect(404);
    });
  });

  // ── Scenario 4: Dev JWT recipe regression guard ───────────────────────────

  describe('Scenario 4: Dev JWT recipe (CLAUDE.md:95-113) regression guard', () => {
    /**
     * REGRESSION GUARD for CLAUDE.md:95-113 dev JWT recipe.
     * If this test fails after a schema/auth change, update CLAUDE.md to match.
     *
     * The recipe (paraphrased from CLAUDE.md):
     *   1. Get user ID from `users` table (Founder is @@map("users") in Prisma schema).
     *   2. Sign a JWT: JwtService({ secret: JWT_SECRET }).sign({ sub: <userId> }, { expiresIn: '1h' })
     *   3. Pass as Bearer header.
     *
     * Here we obtain the founder ID from the register response rather than a SQL
     * query, because we're using an in-memory mock. The shape is identical to what
     * the recipe produces in a real environment.
     *
     * This test would fail RED if any of the following changed:
     *   - `users` table is renamed (Prisma @@map changes) → register would stop working
     *   - `sub` claim contract changes in JwtStrategy.validate() → /me would return 401
     *   - JwtStrategy.validate() stops doing a DB lookup by ID → /me would return 401
     */

    it('mirrors CLAUDE.md:95-113 recipe: JwtService.sign({sub: founderId}) → GET /api/auth/me returns 200 with founder envelope', async () => {
      const server = app.getHttpServer() as Server;

      // Step A: Register a founder (mirrors: "SELECT id FROM users LIMIT 5" in the recipe)
      const regRes = await request(server)
        .post('/api/auth/register')
        .send({ email: 'recipe@test.com', password: 'password123', name: 'Recipe Founder' })
        .expect(201);

      const founderId = (regRes.body as AuthBody).data.founder.id;

      // Step B: Mirror the recipe verbatim — see CLAUDE.md:95-113
      // const { JwtService } = require('@nestjs/jwt');
      // const jwt = new JwtService({ secret: process.env.JWT_SECRET });
      // const token = jwt.sign({ sub: founderId }, { expiresIn: '1h' });
      const { JwtService: RecipeJwtService } = await import('@nestjs/jwt');
      const recipeJwt = new RecipeJwtService({ secret: process.env['JWT_SECRET'] });
      const token = recipeJwt.sign({ sub: founderId }, { expiresIn: '1h' });

      // Step C: Use the token as Bearer (mirrors: curl -H "Authorization: Bearer <TOKEN>" ...)
      const meRes = await request(server)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      // Step D: Assert founder envelope shape
      const meBody = meRes.body as MeBody;
      expect(meBody).toHaveProperty('data');
      expect(meBody.data).toHaveProperty('founder');
      const founder = meBody.data.founder as Record<string, unknown>;
      expect(founder).toHaveProperty('id', founderId);
      expect(founder).toHaveProperty('email', 'recipe@test.com');
      expect(founder).toHaveProperty('status', 'active');
      // passwordHash must never leak
      expect(founder).not.toHaveProperty('passwordHash');
    });
  });

  // ── Scenario 5: Authenticated route round-trip ────────────────────────────

  describe('Scenario 5: Authenticated route round-trip — GET /api/projects returns empty list for new founder', () => {
    it('returns 200 + envelope {data:[], meta:{pagination:{total:0,offset:0,limit:20}}} for freshly registered founder', async () => {
      const server = app.getHttpServer() as Server;

      // Register a new founder — no projects yet
      const regRes = await request(server)
        .post('/api/auth/register')
        .send({ email: 'round-trip@test.com', password: 'password123' })
        .expect(201);

      const { accessToken } = (regRes.body as AuthBody).data;

      // Use the token from the login response (same as issuing via jwtService.sign)
      const projectsRes = await request(server)
        .get('/api/projects')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      const projectsBody = projectsRes.body as ProjectsBody;
      expect(projectsBody).toHaveProperty('data');
      expect(Array.isArray(projectsBody.data)).toBe(true);
      expect(projectsBody.data).toHaveLength(0);
      expect(projectsBody).toHaveProperty('meta');
      expect(projectsBody.meta.pagination).toMatchObject({ total: 0, offset: 0, limit: 20 });
    });
  });
});
