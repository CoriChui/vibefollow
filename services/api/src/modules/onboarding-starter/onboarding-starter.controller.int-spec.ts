/**
 * OnboardingStarterController integration test.
 *
 * Uses the full AppModule (same pattern as test-email.controller.int-spec.ts)
 * with a real PrismaService pointing at the test database.
 *
 * The suite seeds a founder + project + 3 onboarding_starter_emails rows +
 * a Domain row (unverified, so trial-subdomain From is used).
 *
 * Tests:
 *   GET  /api/projects/:projectId/onboarding/starter-emails
 *     1. No JWT → 401
 *     2. Non-owner founder → 404
 *     3. Owner with all three moments → 200, correct statuses/isFallback
 *
 *   POST /api/projects/:projectId/onboarding/send-sample
 *     4. Sends the chosen starter email to the founder and returns a messageId
 *     5. Non-owner founder → 404
 *
 * TZ=UTC enforced by jest.setup.cjs / jest-int.setup.cjs.
 *
 * Run with:
 *   cd services/api && DATABASE_URL="postgresql://ai_revenue_manager:dev@localhost:51364/ai_revenue_manager_test_db" \
 *     REDIS_URL="redis://localhost:51663" \
 *     npx jest --config jest-int.config.cjs --runInBand onboarding-starter.controller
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

// ── Test IDs ──────────────────────────────────────────────────────────────────

const OWNER_FOUNDER_ID = 'a0000001-0001-4001-8001-000000000001';
const FOREIGN_FOUNDER_ID = 'a0000002-0002-4002-8002-000000000002';
const PROJECT_ID = 'a0000003-0003-4003-8003-000000000003';
const DOMAIN_ID = 'a0000004-0004-4004-8004-000000000004';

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

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('OnboardingStarterController (int)', () => {
  let app: NestExpressApplication;
  let prismaClient: PrismaClient;
  let redisClient: Redis;
  let realRedis: Redis;
  let senderCalls: Array<{ from: string; to: string; subject: string; html: string }>;
  let senderMock: { send: jest.Mock };

  beforeAll(async () => {
    // Real Prisma client against the test DB (DATABASE_URL set above).
    prismaClient = new PrismaClient();
    await prismaClient.$connect();

    // Clean up any leftover rows from a previous run using the fixed IDs.
    await prismaClient.onboardingStarterEmail.deleteMany({ where: { projectId: PROJECT_ID } });
    await prismaClient.domain.deleteMany({ where: { projectId: PROJECT_ID } });
    await prismaClient.project.deleteMany({ where: { id: PROJECT_ID } });
    await prismaClient.founder.deleteMany({
      where: { id: { in: [OWNER_FOUNDER_ID, FOREIGN_FOUNDER_ID] } },
    });

    // Seed founders
    await prismaClient.founder.createMany({
      data: [
        {
          id: OWNER_FOUNDER_ID,
          email: 'onboarding-starter-owner@int-test.example.com',
          status: 'active',
        },
        {
          id: FOREIGN_FOUNDER_ID,
          email: 'onboarding-starter-foreign@int-test.example.com',
          status: 'active',
        },
      ],
    });

    // Seed project owned by OWNER_FOUNDER_ID
    await prismaClient.project.create({
      data: {
        id: PROJECT_ID,
        founderId: OWNER_FOUNDER_ID,
        name: 'Starter Email Int Test',
        timezone: 'UTC',
      },
    });

    // Seed an unverified Domain row (the common post-domain-step state).
    // dkimVerified=false → From uses the bare local-part on the trial parent.
    // The no-row case is covered separately (trial-parent fallback test below).
    await prismaClient.domain.create({
      data: {
        id: DOMAIN_ID,
        projectId: PROJECT_ID,
        name: 'acme-int-test.io',
        dkimVerified: false,
        transientSendActive: true,
        status: 'pending_dns',
      },
    });

    // Seed 3 starter email rows in mixed states.
    // The 'welcome' row has a recognizable subject/html for the send-sample test.
    await prismaClient.onboardingStarterEmail.createMany({
      data: [
        {
          projectId: PROJECT_ID,
          moment: 'welcome',
          status: 'ready',
          subjectSamples: ['Welcome!', 'Hi there'],
          // Raw personalization token on purpose — send-sample must fill it
          // before the email reaches the sender (prod incident 2026-06-07).
          html: '<p>Hi {{first_name}}, welcome to the int-test project</p>',
          text: 'Hi {{first_name}}, welcome to the int-test project',
          isFallback: false,
        },
        {
          projectId: PROJECT_ID,
          moment: 'onboarding_stall',
          status: 'pending',
          subjectSamples: [],
          html: '',
          text: '',
          isFallback: false,
        },
        {
          projectId: PROJECT_ID,
          moment: 'trial_expiring',
          status: 'ready',
          subjectSamples: ['Trial ending soon'],
          html: '<p>Trial</p>',
          text: 'Trial',
          isFallback: true,
        },
      ],
    });

    // Build the NestJS app using AppModule with PrismaService pointed at test DB.
    const prismaServiceProxy = Object.assign(
      Object.create(prismaClient as object),
      prismaClient,
    ) as PrismaClient;

    senderCalls = [];
    senderMock = {
      send: jest
        .fn()
        .mockImplementation((msg: { from: string; to: string; subject: string; html: string }) => {
          senderCalls.push({ from: msg.from, to: msg.to, subject: msg.subject, html: msg.html });
          return Promise.resolve({ messageId: 'mock-msg-001' });
        }),
    };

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
      .useValue(senderMock)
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

    // Clean up seeded rows
    await prismaClient.onboardingStarterEmail.deleteMany({ where: { projectId: PROJECT_ID } });
    await prismaClient.domain.deleteMany({ where: { projectId: PROJECT_ID } });
    await prismaClient.project.deleteMany({ where: { id: PROJECT_ID } });
    await prismaClient.founder.deleteMany({
      where: { id: { in: [OWNER_FOUNDER_ID, FOREIGN_FOUNDER_ID] } },
    });
    await prismaClient.$disconnect();
  });

  beforeEach(() => {
    senderCalls.length = 0;
    senderMock.send.mockImplementation(
      (msg: { from: string; to: string; subject: string; html: string }) => {
        senderCalls.push({ from: msg.from, to: msg.to, subject: msg.subject, html: msg.html });
        return Promise.resolve({ messageId: 'mock-msg-001' });
      },
    );
  });

  // ── GET starter-emails ───────────────────────────────────────────────────────

  // ── 1. No JWT → 401 ─────────────────────────────────────────────────────────

  it('returns 401 when no JWT is provided', async () => {
    await request(app.getHttpServer())
      .get(`/api/projects/${PROJECT_ID}/onboarding/starter-emails`)
      .expect(401);
  });

  // ── 2. Non-owner founder → 404 ───────────────────────────────────────────────

  it('returns 404 when called by a founder who does not own the project', async () => {
    await request(app.getHttpServer())
      .get(`/api/projects/${PROJECT_ID}/onboarding/starter-emails`)
      .set('Authorization', `Bearer ${makeJwt(FOREIGN_FOUNDER_ID)}`)
      .expect(404);
  });

  // ── 3. Owner gets all 3 moments with correct statuses ───────────────────────

  it('returns all three moments with their statuses', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/projects/${PROJECT_ID}/onboarding/starter-emails`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .expect(200);

    const items = (
      res.body as {
        data: {
          items: Array<{
            id: string;
            moment: string;
            status: string;
            subjectSamples: string[];
            html: string;
            text: string;
            isFallback: boolean;
          }>;
        };
      }
    ).data.items;
    expect(items).toHaveLength(3);
    expect(items.find((i) => i.moment === 'welcome')!.status).toBe('ready');
    expect(items.find((i) => i.moment === 'onboarding_stall')!.status).toBe('pending');
    expect(items.find((i) => i.moment === 'trial_expiring')!.isFallback).toBe(true);

    // Lock the full response contract on the welcome item.
    const welcome = items.find((i) => i.moment === 'welcome')!;
    expect(typeof welcome.id).toBe('string');
    expect(welcome.id.length).toBeGreaterThan(0);
    expect(welcome.subjectSamples).toEqual(['Welcome!', 'Hi there']);
    // The LIST endpoint returns the RAW stored content, token included — the
    // reveal preview substitutes a sample name client-side. Only send-sample
    // fills tokens server-side (with the founder's name).
    expect(welcome.html).toBe('<p>Hi {{first_name}}, welcome to the int-test project</p>');
    expect(welcome.text).toBe('Hi {{first_name}}, welcome to the int-test project');
  });

  // ── POST send-sample ──────────────────────────────────────────────────────────

  // ── 4. Sends starter email to the founder and returns messageId ──────────────

  it('sends the chosen starter email to the founder and returns a messageId', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/onboarding/send-sample`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .send({ moment: 'welcome' })
      .expect(200);

    const body = (res.body as { data: { ok: boolean; messageId?: string } }).data;
    expect(body.ok).toBe(true);
    expect(body.messageId).toBeDefined();

    // The EMAIL_SENDER spy must have been called once with the starter email content.
    expect(senderCalls).toHaveLength(1);
    // Subject comes from the seeded subjectSamples[0] ('Welcome!')
    expect(senderCalls[0].subject).toBe('Welcome!');
    // HTML contains our recognizable seeded snippet.
    expect(senderCalls[0].html).toContain('welcome to the int-test project');
    // The raw {{first_name}} token must be filled before sending — the seeded
    // founder has no name, so the fallback 'there' applies.
    expect(senderCalls[0].html).not.toContain('{{');
    expect(senderCalls[0].html).toContain('Hi there,');
    // Sample is delivered to the authenticated founder's own email.
    expect(senderCalls[0].to).toBe('onboarding-starter-owner@int-test.example.com');
    // From: bare local-part on the trial parent (dkimVerified=false on the
    // seeded domain). Plus-addressing was dropped in resolveFromAddress.
    expect(senderCalls[0].from).toMatch(/^hello@/);
  });

  // ── 5. Non-owner → 404 ───────────────────────────────────────────────────────

  it('returns 404 when send-sample is called by a non-owner', async () => {
    await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/onboarding/send-sample`)
      .set('Authorization', `Bearer ${makeJwt(FOREIGN_FOUNDER_ID)}`)
      .send({ moment: 'welcome' })
      .expect(404);
  });

  // ── 6. Not-ready moment → 404 starter_email_not_ready, no send ───────────────

  it('returns 404 starter_email_not_ready for a pending moment and does not send', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/projects/${PROJECT_ID}/onboarding/send-sample`)
      .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
      .send({ moment: 'onboarding_stall' }) // seeded as status='pending' with empty html
      .expect(404);

    const body = res.body as { errors: Array<{ code: string }> };
    expect(body.errors[0].code).toBe('starter_email_not_ready');
    // No email is sent for a not-ready moment.
    expect(senderCalls).toHaveLength(0);
  });

  // ── 7. No Domain row → trial-parent fallback (prod regression 2026-06-07) ────
  // The reveal step precedes domain setup (wizard step 2 vs step 4), so a
  // founder sending a sample has NO Domain row yet. TestEmailService must fall
  // back to the trial parent instead of 400 domain_not_registered.

  it('sends via the trial parent when the project has no Domain row', async () => {
    await prismaClient.domain.delete({ where: { id: DOMAIN_ID } });
    try {
      const res = await request(app.getHttpServer())
        .post(`/api/projects/${PROJECT_ID}/onboarding/send-sample`)
        .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
        .send({ moment: 'welcome' })
        .expect(200);

      const body = (res.body as { data: { ok: boolean; messageId?: string } }).data;
      expect(body.ok).toBe(true);
      expect(senderCalls).toHaveLength(1);
      expect(senderCalls[0].from).toMatch(/^hello@/);
    } finally {
      // Restore the row so this test stays order-independent.
      await prismaClient.domain.create({
        data: {
          id: DOMAIN_ID,
          projectId: PROJECT_ID,
          name: 'acme-int-test.io',
          dkimVerified: false,
          transientSendActive: true,
          status: 'pending_dns',
        },
      });
    }
  });
});
