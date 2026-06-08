/**
 * StripeImportController integration test.
 *
 * Uses the full AppModule with a real PrismaService pointing at the test DB.
 * The Stripe factory and BullMQ StripeImport queue are stubbed so no real
 * Stripe calls or worker jobs run.
 *
 * Tests:
 *   POST /api/projects/:projectId/stripe-import/backfill
 *     1. 401 when no JWT
 *     2. 404 when called by a founder who does not own the project
 *     3. 400 stripe_not_connected when no connection exists
 *     4. Creates ImportJob (kind=stripe) and enqueues — returns {jobId, status}
 *     5. Idempotency: second call while job queued|importing returns the same
 *        jobId without creating a duplicate
 *
 * Run with:
 *   TESTURL=$(grep -m1 "^DATABASE_URL" services/api/.env | sed 's/DATABASE_URL=//; s/"//g; s|/ai_revenue_manager_db|/ai_revenue_manager_test_db|') && \
 *   DOCKER_HOST=unix://$HOME/.docker/run/docker.sock DATABASE_URL="$TESTURL" \
 *   pnpm --filter @ai-revenue-manager/api exec jest stripe-import.controller --config jest-int.config.cjs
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

const OWNER_FOUNDER_ID = 'c1000001-0001-4001-8001-000000000011';
const FOREIGN_FOUNDER_ID = 'c2000002-0002-4002-8002-000000000022';
const PROJECT_ID = 'c3000003-0003-4003-8003-000000000033';

const FAKE_ACCOUNT_ID = 'acct_fakeimport999';
const RESTRICTED_KEY = 'rk_test_stripe_import_int_abc123';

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
    accounts: {
      retrieve: () => Promise.resolve({ id: FAKE_ACCOUNT_ID }),
    },
  }) as unknown as import('stripe').default;

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('StripeImportController (int)', () => {
  let app: NestExpressApplication;
  let prismaClient: PrismaClient;
  let redisClient: Redis;
  let realRedis: Redis;
  let stripeImportQueueMock: { add: jest.Mock<Promise<unknown>, [string, unknown, unknown]> };

  beforeAll(async () => {
    prismaClient = new PrismaClient();
    await prismaClient.$connect();

    // Clean up any leftover rows
    await prismaClient.importJob.deleteMany({ where: { projectId: PROJECT_ID } });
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
          email: 'stripe-import-owner@int-test.example.com',
          status: 'active',
        },
        {
          id: FOREIGN_FOUNDER_ID,
          email: 'stripe-import-foreign@int-test.example.com',
          status: 'active',
        },
      ],
    });

    // Seed project
    await prismaClient.project.create({
      data: {
        id: PROJECT_ID,
        founderId: OWNER_FOUNDER_ID,
        name: 'Stripe Import Int Test',
        timezone: 'UTC',
      },
    });

    // Build the NestJS app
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

    stripeImportQueueMock = {
      add: jest
        .fn<Promise<unknown>, [string, unknown, unknown]>()
        .mockResolvedValue({ id: 'bq-job-001' }),
    };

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
      .overrideProvider(getQueueToken(QueueName.CsvImport))
      .useValue({ add: jest.fn().mockResolvedValue(undefined), opts: { connection: realRedis } })
      .overrideProvider(getQueueToken(QueueName.StripeImport))
      .useValue({ ...stripeImportQueueMock, opts: { connection: realRedis } })
      .overrideProvider(getQueueToken(DKIM_POLL_QUEUE_NAME))
      .useValue({ add: jest.fn().mockResolvedValue(undefined), opts: { connection: realRedis } })
      .overrideProvider(EMAIL_SENDER)
      .useValue({ send: jest.fn().mockResolvedValue({ messageId: 'mock-msg' }) })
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

    await prismaClient.importJob.deleteMany({ where: { projectId: PROJECT_ID } });
    await prismaClient.stripeConnection.deleteMany({ where: { projectId: PROJECT_ID } });
    await prismaClient.project.deleteMany({ where: { id: PROJECT_ID } });
    await prismaClient.founder.deleteMany({
      where: { id: { in: [OWNER_FOUNDER_ID, FOREIGN_FOUNDER_ID] } },
    });
    await prismaClient.$disconnect();
  });

  beforeEach(async () => {
    // Clean import jobs between tests
    await prismaClient.importJob.deleteMany({ where: { projectId: PROJECT_ID } });
    stripeImportQueueMock.add.mockClear();
  });

  // ── 1. No JWT → 401 ──────────────────────────────────────────────────────────

  it('returns 401 when no JWT is provided', async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-import/backfill`)
      .send({})
      .expect(401);
  });

  // ── 2. Foreign founder → 404 ─────────────────────────────────────────────────

  it('returns 404 when called by a founder who does not own the project', async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-import/backfill`)
      .set('Authorization', `Bearer ${makeJwt(FOREIGN_FOUNDER_ID)}`)
      .send({})
      .expect(404);
  });

  // ── 3. No Stripe connection → 400 ────────────────────────────────────────────

  it('returns 400 stripe_not_connected when no active connection exists', async () => {
    // No stripe_connections row seeded for this project
    const res = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-import/backfill`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .send({})
      .expect(400);

    const body = res.body as { errors: Array<{ code: string }> };
    expect(body.errors[0].code).toBe('stripe_not_connected');
    expect(stripeImportQueueMock.add).not.toHaveBeenCalled();
  });

  // ── 4. Happy path — creates job and enqueues ──────────────────────────────────

  it('creates an ImportJob (kind=stripe) and enqueues it — returns {jobId, status}', async () => {
    // First connect a Stripe key
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .send({ restrictedKey: RESTRICTED_KEY })
      .expect(201);

    const res = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-import/backfill`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .send({ backfillMonths: 6 })
      .expect(202);

    const body = res.body as { data: { jobId: string; status: string } };
    expect(body.data.jobId).toBeDefined();
    expect(body.data.status).toBe('queued');

    // DB row was created with correct fields
    const dbJob = await prismaClient.importJob.findUnique({ where: { id: body.data.jobId } });
    expect(dbJob).not.toBeNull();
    expect(dbJob!.kind).toBe('stripe');
    expect(dbJob!.filename).toBe('Stripe backfill');
    expect(dbJob!.sizeBytes).toBe(0);
    expect(dbJob!.backfillMonths).toBe(6);
    expect(dbJob!.status).toBe('queued');

    // BullMQ queue.add was called with the correct payload
    expect(stripeImportQueueMock.add).toHaveBeenCalledTimes(1);
    const [jobName, jobPayload, jobOpts] = stripeImportQueueMock.add.mock.calls[0];
    expect(jobName).toBe('stripe-backfill');
    expect(jobPayload).toEqual({ jobId: body.data.jobId, projectId: PROJECT_ID });
    expect(jobOpts).toMatchObject({
      attempts: 3,
      backoff: { type: 'exponential', delay: 5_000 },
    });
  });

  // ── 5. Idempotency — second call while in-flight returns existing job ─────────

  it('idempotency: second POST while job is queued returns the same jobId, no second enqueue', async () => {
    // Connect Stripe first
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .send({ restrictedKey: RESTRICTED_KEY });

    // First backfill
    const res1 = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-import/backfill`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .send({})
      .expect(202);
    const body1 = res1.body as { data: { jobId: string; status: string } };

    // Second backfill (while first is still queued)
    const res2 = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-import/backfill`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .send({})
      .expect(202);
    const body2 = res2.body as { data: { jobId: string; status: string } };

    // Same job returned
    expect(body2.data.jobId).toBe(body1.data.jobId);

    // Queue was only called once (the second call didn't enqueue)
    expect(stripeImportQueueMock.add).toHaveBeenCalledTimes(1);

    // Only one ImportJob in the DB
    const jobCount = await prismaClient.importJob.count({ where: { projectId: PROJECT_ID } });
    expect(jobCount).toBe(1);
  });

  // ── 6. backfillMonths null → all-time ────────────────────────────────────────

  it('accepts null backfillMonths (all-time import)', async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-connection`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .send({ restrictedKey: RESTRICTED_KEY });

    const res = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/stripe-import/backfill`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .send({ backfillMonths: null })
      .expect(202);

    const body = res.body as { data: { jobId: string } };
    const dbJob = await prismaClient.importJob.findUnique({ where: { id: body.data.jobId } });
    expect(dbJob!.backfillMonths).toBeNull();
  });
});
