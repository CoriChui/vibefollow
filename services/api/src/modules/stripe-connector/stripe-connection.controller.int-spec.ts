/**
 * StripeConnectionController integration test.
 *
 * Uses the full AppModule with a real PrismaService pointing at the test
 * database. The Stripe factory (STRIPE_CLIENT_FACTORY) is overridden with a
 * no-network stub so no real Stripe calls happen — the stored bytes test is
 * the key assertion for encryption correctness.
 *
 * Tests:
 *   POST /api/projects/:projectId/stripe-connection
 *     1. 401 when no JWT
 *     2. 404 when called by a foreign founder
 *     3. 400 when sk_live_ key supplied
 *     4. Persists connection — stored bytes != plaintext key
 *     5. Returns {stripeAccountId, status} — never the key
 *
 *   GET /api/projects/:projectId/stripe-connection
 *     6. Returns connected status without the token
 *
 *   DELETE /api/projects/:projectId/stripe-connection
 *     7. Removes the row, subsequent GET returns connected:false
 *
 * Run with:
 *   TESTURL=$(grep -m1 "^DATABASE_URL" services/api/.env | sed 's/DATABASE_URL=//; s/"//g; s|/ai_revenue_manager_db|/ai_revenue_manager_test_db|') && \
 *   DOCKER_HOST=unix://$HOME/.docker/run/docker.sock DATABASE_URL="$TESTURL" \
 *   pnpm --filter @ai-revenue-manager/api exec jest stripe-connection.controller --config jest-int.config.cjs
 */

// Set env vars BEFORE NestJS module imports so ConfigModule validation passes.
process.env['JWT_SECRET'] = 'a'.repeat(40);
process.env['DATABASE_URL'] ??=
  'postgresql://ai_revenue_manager:dev@localhost:51364/ai_revenue_manager_test_db';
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
process.env['STRIPE_SECRET_KEY'] = 'sk_test_integration_placeholder';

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
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../app.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GoogleStrategy } from '../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';
import { REDIS_CLIENT } from '../../common/redis/redis.tokens.js';
import { QueueName } from '../../queues/queue-names.js';
import { EMAIL_SENDER } from '../email-sending/email-sender.port.js';
import { DKIM_POLL_QUEUE_NAME } from '../email-domains/dkim-poll.constants.js';
import { STRIPE_CLIENT_FACTORY, type StripeClientFactory } from './stripe-connection.service.js';

// ── Test IDs ──────────────────────────────────────────────────────────────────

const OWNER_FOUNDER_ID = 'b1000001-0001-4001-8001-000000000011';
const FOREIGN_FOUNDER_ID = 'b2000002-0002-4002-8002-000000000022';
const PROJECT_ID = 'b3000003-0003-4003-8003-000000000033';

const FAKE_ACCOUNT_ID = 'acct_faketest999';
const RESTRICTED_KEY = 'rk_test_int_spec_key_abc123';

// ── JWT helper ────────────────────────────────────────────────────────────────

function makeJwt(founderId: string): string {
  const jwt = new JwtService({ secret: process.env['JWT_SECRET'] });
  return jwt.sign({ sub: founderId });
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

// ── Fake Stripe factory (no network) ─────────────────────────────────────────

const fakeStripeFactory: StripeClientFactory = (_key: string) =>
  ({
    // Validation probes customers.list (the required Customers:read scope).
    customers: {
      list: () => Promise.resolve({ data: [], object: 'list' }),
    },
    // Best-effort display account id.
    accounts: {
      retrieve: () => Promise.resolve({ id: FAKE_ACCOUNT_ID }),
    },
  }) as unknown as import('stripe').default;

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('StripeConnectionController (int)', () => {
  let app: NestExpressApplication;
  let prismaClient: PrismaClient;
  let redisClient: Redis;
  let realRedis: Redis;

  beforeAll(async () => {
    prismaClient = new PrismaClient();
    await prismaClient.$connect();

    // Clean up any leftover rows from a previous run
    await prismaClient.stripeConnection.deleteMany({ where: { projectId: PROJECT_ID } });
    await prismaClient.project.deleteMany({ where: { id: PROJECT_ID } });
    await prismaClient.founder.deleteMany({
      where: { id: { in: [OWNER_FOUNDER_ID, FOREIGN_FOUNDER_ID] } },
    });

    // Seed founders
    await prismaClient.founder.createMany({
      data: [
        {
          id: OWNER_FOUNDER_ID,
          email: 'stripe-conn-owner@int-test.example.com',
          status: 'active',
        },
        {
          id: FOREIGN_FOUNDER_ID,
          email: 'stripe-conn-foreign@int-test.example.com',
          status: 'active',
        },
      ],
    });

    // Seed project owned by OWNER_FOUNDER_ID
    await prismaClient.project.create({
      data: {
        id: PROJECT_ID,
        founderId: OWNER_FOUNDER_ID,
        name: 'Stripe Conn Int Test',
        timezone: 'UTC',
      },
    });

    // Build the NestJS app using AppModule
    const prismaServiceProxy = Object.assign(
      Object.create(prismaClient as object),
      prismaClient,
    ) as PrismaClient;

    redisClient = new IORedisMock();
    const redisUrl = new URL(process.env['REDIS_URL'] ?? 'redis://localhost:51663');
    realRedis = new IORedis({
      host: redisUrl.hostname,
      port: redisUrl.port ? parseInt(redisUrl.port, 10) : 6379,
      maxRetriesPerRequest: null,
    });

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaServiceProxy)
      .overrideProvider(GoogleStrategy)
      .useClass(MockGoogleStrategy)
      .overrideProvider(REDIS_CLIENT)
      .useValue(redisClient)
      .overrideProvider(getQueueToken(QueueName.Ingest))
      .useValue({ add: jest.fn().mockResolvedValue(undefined), opts: { connection: realRedis } })
      .overrideProvider(getQueueToken(DKIM_POLL_QUEUE_NAME))
      .useValue({ add: jest.fn().mockResolvedValue(undefined), opts: { connection: realRedis } })
      .overrideProvider(EMAIL_SENDER)
      .useValue({ send: jest.fn().mockResolvedValue({ messageId: 'mock-msg' }) })
      // Override the Stripe factory so no real Stripe calls happen
      .overrideProvider(STRIPE_CLIENT_FACTORY)
      .useValue(fakeStripeFactory)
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

    // Clean up
    await prismaClient.stripeConnection.deleteMany({ where: { projectId: PROJECT_ID } });
    await prismaClient.project.deleteMany({ where: { id: PROJECT_ID } });
    await prismaClient.founder.deleteMany({
      where: { id: { in: [OWNER_FOUNDER_ID, FOREIGN_FOUNDER_ID] } },
    });
    await prismaClient.$disconnect();
  });

  // Reset connection before each test to ensure isolation
  beforeEach(async () => {
    await prismaClient.stripeConnection.deleteMany({ where: { projectId: PROJECT_ID } });
  });

  // ── 1. No JWT → 401 ─────────────────────────────────────────────────────────

  it('returns 401 when no JWT is provided', async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .send({ restrictedKey: RESTRICTED_KEY })
      .expect(401);
  });

  // ── 2. Foreign founder → 404 ─────────────────────────────────────────────────

  it('returns 404 when POST called by a founder who does not own the project', async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .set('Authorization', `Bearer ${makeJwt(FOREIGN_FOUNDER_ID)}`)
      .send({ restrictedKey: RESTRICTED_KEY })
      .expect(404);
  });

  it('returns 404 when GET called by a founder who does not own the project', async () => {
    await request(app.getHttpServer())
      .get(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .set('Authorization', `Bearer ${makeJwt(FOREIGN_FOUNDER_ID)}`)
      .expect(404);
  });

  it('returns 404 when DELETE called by a founder who does not own the project', async () => {
    await request(app.getHttpServer())
      .delete(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .set('Authorization', `Bearer ${makeJwt(FOREIGN_FOUNDER_ID)}`)
      .expect(404);
  });

  // ── 3. sk_live_ key → 400 ────────────────────────────────────────────────────

  it('returns 400 with stripe_live_key_rejected for a live secret key', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .send({ restrictedKey: 'sk_live_bad_key_123' })
      .expect(400);

    const body = res.body as { errors: Array<{ code: string }> };
    expect(body.errors[0].code).toBe('stripe_live_key_rejected');

    // Nothing stored
    const row = await prismaClient.stripeConnection.findUnique({
      where: { projectId: PROJECT_ID },
    });
    expect(row).toBeNull();
  });

  // ── 4. POST persists — stored bytes != plaintext key ────────────────────────

  it('POST persists connection: access_token is encrypted bytes, not the plaintext key', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .send({ restrictedKey: RESTRICTED_KEY })
      .expect(201);

    const body = res.body as { data: { stripeAccountId: string; status: string } };
    expect(body.data.stripeAccountId).toBe(FAKE_ACCOUNT_ID);
    expect(body.data.status).toBe('active');

    // Key must never appear in the response
    expect(JSON.stringify(body)).not.toContain(RESTRICTED_KEY);

    // Stored value must be encrypted bytes — not the plaintext key
    const row = await prismaClient.stripeConnection.findUnique({
      where: { projectId: PROJECT_ID },
    });
    expect(row).not.toBeNull();
    expect(row!.stripeAccountId).toBe(FAKE_ACCOUNT_ID);
    expect(row!.status).toBe('active');

    // access_token is stored as a Bytes column — Prisma returns a Buffer or Uint8Array
    // depending on Node version. Either way, the bytes must NOT equal the plaintext key.
    const storedToken = row!.accessToken;
    // Confirm it's a binary type (Buffer extends Uint8Array)
    expect(storedToken instanceof Uint8Array || Buffer.isBuffer(storedToken)).toBe(true);
    // Normalise to Buffer for encoding comparisons
    const tokenBuf = Buffer.from(storedToken);
    expect(tokenBuf.toString('utf8')).not.toBe(RESTRICTED_KEY);
    expect(tokenBuf.toString('hex')).not.toBe(Buffer.from(RESTRICTED_KEY, 'utf8').toString('hex'));
  });

  // ── 5. GET returns connected status without the token ────────────────────────

  it('GET returns connected status — never the access token', async () => {
    // Seed a connection first
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .send({ restrictedKey: RESTRICTED_KEY })
      .expect(201);

    const res = await request(app.getHttpServer())
      .get(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .expect(200);

    const body = res.body as {
      data: {
        connected: boolean;
        stripeAccountId?: string;
        status?: string;
        lastBackfillAt?: string | null;
      };
    };
    expect(body.data.connected).toBe(true);
    expect(body.data.stripeAccountId).toBe(FAKE_ACCOUNT_ID);
    expect(body.data.status).toBe('active');
    // Never leaks the token
    expect(JSON.stringify(body)).not.toContain(RESTRICTED_KEY);
    expect(JSON.stringify(body)).not.toContain('accessToken');
  });

  // ── 6. GET with no connection returns connected:false ───────────────────────

  it('GET returns {connected:false} when no connection exists', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .expect(200);

    const body = res.body as { data: { connected: boolean } };
    expect(body.data.connected).toBe(false);
  });

  // ── 7. DELETE removes the row; subsequent GET shows disconnected ─────────────

  it('DELETE removes the connection row and GET then shows connected:false', async () => {
    // Seed a connection first
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .send({ restrictedKey: RESTRICTED_KEY })
      .expect(201);

    // Delete
    await request(app.getHttpServer())
      .delete(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .expect(204);

    // Row must be gone from DB
    const row = await prismaClient.stripeConnection.findUnique({
      where: { projectId: PROJECT_ID },
    });
    expect(row).toBeNull();

    // GET confirms disconnected
    const res = await request(app.getHttpServer())
      .get(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .expect(200);

    const body = res.body as { data: { connected: boolean } };
    expect(body.data.connected).toBe(false);
  });
});
