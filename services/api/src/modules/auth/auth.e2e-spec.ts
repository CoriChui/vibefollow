/**
 * Auth E2E test suite.
 * Uses an in-memory Map-based PrismaService mock — no real DB required.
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
// Stub Google OAuth credentials so GoogleStrategy registers properly with passport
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
import { GoogleStrategy } from './strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';

// ── Response-shape types ──────────────────────────────────────────────────────

type FounderDto = { id: string; email: string; name: string | null; status: 'active' | 'disabled' };
type AuthBody = { data: { accessToken: string; founder: FounderDto } };
type MeBody = { data: { founder: FounderDto; concierge?: unknown[] } };
type ErrorBody = { errors: Array<{ code: string; message: string; field?: string }> };

interface FounderRow {
  id: string;
  email: string;
  passwordHash: string | null;
  googleSub: string | null;
  name: string | null;
  avatarUrl: string | null;
  status: 'active' | 'disabled';
  lastLoginAt: Date | null;
  chatFirstUiMode: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const FIXED_GOOGLE_PROFILE = {
  googleSub: 'gsub-1',
  email: 'g@x.com',
  name: 'G',
  avatarUrl: undefined as string | undefined,
};

/**
 * A concrete PassportStrategy that properly registers with passport's 'google' name
 * but bypasses the real OAuth flow by having its authenticate() method directly call
 * this.success() with the fixed profile.
 */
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

  // Override authenticate so the 'google' route also works (redirects to /)
  // For callback, passport calls validate() then success()
  validate(): typeof FIXED_GOOGLE_PROFILE {
    return FIXED_GOOGLE_PROFILE;
  }

  // Override authenticate for GET /auth/google to avoid real OAuth redirect errors in test
  authenticate(req: import('express').Request, _options?: object) {
    // For the callback URL, simulate success
    if (req.path.includes('callback')) {
      this.success(FIXED_GOOGLE_PROFILE);
      return;
    }
    // For the initiation URL, simulate a redirect
    this.redirect('http://accounts.google.com/o/oauth2/auth?test=1');
  }
}

let idCounter = 0;
function nextId() {
  return `test-uuid-${++idCounter}`;
}

// In-memory store exposed so tests can inspect rows
const store = new Map<string, FounderRow>();

function resetStore() {
  store.clear();
  idCounter = 0;
}

function findFounder(where: {
  id?: string;
  email?: string;
  googleSub?: string;
}): Promise<FounderRow | null> {
  for (const row of store.values()) {
    if (where.id && row.id === where.id) return Promise.resolve(row);
    if (where.email && row.email.toLowerCase() === where.email.toLowerCase())
      return Promise.resolve(row);
    if (where.googleSub !== undefined && row.googleSub === where.googleSub)
      return Promise.resolve(row);
  }
  return Promise.resolve(null);
}

function createFounder(data: Partial<FounderRow>): Promise<FounderRow> {
  const row: FounderRow = {
    id: data.id ?? nextId(),
    email: data.email!,
    passwordHash: data.passwordHash ?? null,
    googleSub: data.googleSub ?? null,
    name: data.name ?? null,
    avatarUrl: data.avatarUrl ?? null,
    status: data.status ?? 'active',
    lastLoginAt: null,
    chatFirstUiMode: data.chatFirstUiMode ?? true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  store.set(row.id, row);
  return Promise.resolve(row);
}

function updateFounder(id: string, data: Partial<FounderRow>): Promise<FounderRow> {
  const existing = store.get(id);
  if (!existing) throw new Error(`Founder ${id} not found`);
  const updated: FounderRow = { ...existing, ...data, updatedAt: new Date() };
  store.set(id, updated);
  return Promise.resolve(updated);
}

function makeMockPrisma() {
  return {
    founder: {
      findUnique: jest.fn(
        ({ where }: { where: { id?: string; email?: string; googleSub?: string } }) =>
          findFounder(where),
      ),
      create: jest.fn(({ data }: { data: Partial<FounderRow> }) => createFounder(data)),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) =>
        updateFounder(where.id, data),
      ),
    },
    // The /auth/me handler now reads ConciergeStateHelper.listForFounder
    // which calls project.findMany. Stub it to [] — these e2e tests
    // verify auth flow shape, not concierge state. Concierge unit tests
    // live in modules/concierge/concierge-state.helper.spec.ts.
    project: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),
  };
}

describe('Auth (e2e)', () => {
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
    resetStore();
    // Restore mock implementations after store reset
    mockPrisma.founder.findUnique.mockImplementation(
      ({ where }: { where: { id?: string; email?: string; googleSub?: string } }) =>
        findFounder(where),
    );
    mockPrisma.founder.create.mockImplementation(({ data }: { data: Partial<FounderRow> }) =>
      createFounder(data),
    );
    mockPrisma.founder.update.mockImplementation(
      ({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) =>
        updateFounder(where.id, data),
    );
  });

  describe('POST /api/auth/register', () => {
    it('returns 201 with envelope {data: {accessToken, founder}} — passwordHash never in response', async () => {
      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .post('/api/auth/register')
        .send({ email: 'user@test.com', password: 'password123', name: 'Test User' })
        .expect(201);

      const body = res.body as AuthBody;
      expect(body).toHaveProperty('data');
      expect(body.data).toHaveProperty('accessToken');
      expect(body.data).toHaveProperty('founder');
      const founder = body.data.founder as Record<string, unknown>;
      expect(founder).toHaveProperty('id');
      expect(founder).toHaveProperty('email', 'user@test.com');
      expect(founder).toHaveProperty('status', 'active');
      expect(founder).not.toHaveProperty('passwordHash');
    });

    it('returns 409 with {errors: [{code, message}]} on duplicate email', async () => {
      const server = app.getHttpServer() as Server;
      await request(server)
        .post('/api/auth/register')
        .send({ email: 'dup@test.com', password: 'password123' })
        .expect(201);

      const res = await request(server)
        .post('/api/auth/register')
        .send({ email: 'dup@test.com', password: 'password123' })
        .expect(409);

      const errBody = res.body as ErrorBody;
      expect(errBody).toHaveProperty('errors');
      expect(Array.isArray(errBody.errors)).toBe(true);
      const err = errBody.errors[0] as Record<string, unknown>;
      expect(err).toHaveProperty('code');
      expect(err).toHaveProperty('message');
    });
  });

  describe('POST /api/auth/login', () => {
    it('returns 200 with {data: {accessToken, founder}} on correct creds', async () => {
      const server = app.getHttpServer() as Server;
      await request(server)
        .post('/api/auth/register')
        .send({ email: 'login@test.com', password: 'password123' })
        .expect(201);

      const res = await request(server)
        .post('/api/auth/login')
        .send({ email: 'login@test.com', password: 'password123' })
        .expect(200);

      const loginBody = res.body as AuthBody;
      expect(loginBody.data).toHaveProperty('accessToken');
      const founder = loginBody.data.founder as Record<string, unknown>;
      expect(founder).toHaveProperty('email', 'login@test.com');
    });

    it('returns 401 on wrong password', async () => {
      const server = app.getHttpServer() as Server;
      await request(server)
        .post('/api/auth/register')
        .send({ email: 'login2@test.com', password: 'password123' })
        .expect(201);

      await request(server)
        .post('/api/auth/login')
        .send({ email: 'login2@test.com', password: 'wrongpassword' })
        .expect(401);
    });
  });

  describe('GET /api/auth/me', () => {
    it('returns 401 without Bearer token', async () => {
      const server = app.getHttpServer() as Server;
      await request(server).get('/api/auth/me').expect(401);
    });

    it('returns 200 with {data: {founder}} when Bearer token is valid', async () => {
      const server = app.getHttpServer() as Server;
      const regRes = await request(server)
        .post('/api/auth/register')
        .send({ email: 'me@test.com', password: 'password123' })
        .expect(201);

      const { accessToken } = (regRes.body as AuthBody).data;

      const res = await request(server)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      const meBody = res.body as MeBody;
      expect(meBody.data).toHaveProperty('founder');
      const founder = meBody.data.founder as Record<string, unknown>;
      expect(founder).toHaveProperty('email', 'me@test.com');
      expect(founder).toHaveProperty('chatFirstUiMode', true);
      // M2: concierge state for each owned project. New founders have
      // no projects yet so the array is empty.
      expect(meBody.data).toHaveProperty('concierge');
      expect(meBody.data.concierge).toEqual([]);
    });
  });

  describe('PATCH /api/auth/me/ui-mode', () => {
    it('returns 401 without Bearer token', async () => {
      const server = app.getHttpServer() as Server;
      await request(server)
        .patch('/api/auth/me/ui-mode')
        .send({ chatFirstUiMode: false })
        .expect(401);
    });

    it('flips chatFirstUiMode and the change is visible on a subsequent GET /me', async () => {
      const server = app.getHttpServer() as Server;
      const regRes = await request(server)
        .post('/api/auth/register')
        .send({ email: 'ui-mode@test.com', password: 'password123' })
        .expect(201);
      const { accessToken } = (regRes.body as AuthBody).data;

      const res = await request(server)
        .patch('/api/auth/me/ui-mode')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ chatFirstUiMode: false })
        .expect(200);

      const body = res.body as { data: { chatFirstUiMode: boolean } };
      expect(body.data.chatFirstUiMode).toBe(false);

      const meRes = await request(server)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      const meBody = meRes.body as MeBody;
      const founder = meBody.data.founder as Record<string, unknown>;
      expect(founder.chatFirstUiMode).toBe(false);
    });

    it('rejects non-boolean payload with 400', async () => {
      const server = app.getHttpServer() as Server;
      const regRes = await request(server)
        .post('/api/auth/register')
        .send({ email: 'ui-mode-bad@test.com', password: 'password123' })
        .expect(201);
      const { accessToken } = (regRes.body as AuthBody).data;

      await request(server)
        .patch('/api/auth/me/ui-mode')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ chatFirstUiMode: 'yes' })
        .expect(400);
    });
  });

  describe('GET /api/health', () => {
    it('returns 200 without auth (public endpoint)', async () => {
      const server = app.getHttpServer() as Server;
      await request(server).get('/api/health').expect(200);
    });
  });

  describe('GET /api/auth/google', () => {
    it('returns 302 (passport redirect)', async () => {
      const server = app.getHttpServer() as Server;
      await request(server).get('/api/auth/google').expect(302);
    });
  });

  describe('GET /api/auth/google/callback', () => {
    it('sets arm_session cookie and redirects to FRONTEND_URL', async () => {
      const server = app.getHttpServer() as Server;
      const res = await request(server).get('/api/auth/google/callback').expect(302);

      const setCookieHeader = res.headers['set-cookie'] as string[] | string | undefined;
      const cookies = Array.isArray(setCookieHeader)
        ? setCookieHeader
        : setCookieHeader
          ? [setCookieHeader]
          : [];
      const armCookie = cookies.find((c: string) => c.startsWith('arm_session='));
      expect(armCookie).toBeDefined();
      expect(armCookie).toMatch(/HttpOnly/i);

      const frontendUrl = process.env['FRONTEND_URL'] ?? 'http://localhost:4731';
      expect(res.headers['location']).toBe(frontendUrl);
    });

    it('links googleSub when founder exists with googleSub: null', async () => {
      // Pre-seed founder with same email but no googleSub
      const seeded = await createFounder({
        email: 'g@x.com',
        passwordHash: null,
        googleSub: null,
        status: 'active',
      });

      const server = app.getHttpServer() as Server;
      await request(server).get('/api/auth/google/callback').expect(302);

      const updated = store.get(seeded.id);
      expect(updated?.googleSub).toBe('gsub-1');
    });

    it('redirects to /auth/login?error=oauth_conflict on mismatched googleSub', async () => {
      // Pre-seed founder with different googleSub
      await createFounder({
        email: 'g@x.com',
        passwordHash: null,
        googleSub: 'other-sub',
        status: 'active',
      });

      const server = app.getHttpServer() as Server;
      // The callback now redirects rather than rendering raw JSON at the
      // API origin — the login page reads ?error=oauth_conflict and shows
      // 'That Google account is already linked …'.
      const res = await request(server).get('/api/auth/google/callback').expect(302);
      expect(res.headers['location']).toMatch(/\/auth\/login\?error=oauth_conflict$/);
    });
  });

  describe('issueToken', () => {
    it('produces a verifiable JWT', async () => {
      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .post('/api/auth/register')
        .send({ email: 'jwt@test.com', password: 'password123' })
        .expect(201);

      const { accessToken } = (res.body as AuthBody).data;
      const payload = jwtService.verify<{ sub: string }>(accessToken);
      expect(payload).toHaveProperty('sub');
      expect(typeof payload.sub).toBe('string');
    });
  });
});
