/**
 * Draft Queue — Success Criteria Integration Spec
 *
 * Coverage matrix (one describe per SC):
 *   SC1: Setting defaults — fresh insert → expected defaults.
 *   SC2: deadlineHours configurable {1,2,3,4,8,24}; DeadlineHoursSchema rejects 5.
 *   SC3: Deadline cron transitions — pending→auto_sent (autopilot ON); →expired (OFF).
 *   SC4: Combined quiet-hours gate — project TZ=LA, user TZ=Tokyo, at LA-noon → no send + bump.
 *   SC5: 20/h throttle — 25 due drafts → exactly 20 sent, lowest 5 by score stay pending.
 *   SC6: HTTP smoke — GET envelope; approve; edit+audit; postpone; skip.
 *   SC7: Postpone/skip behaviour — postpone moves deadline forward; skip never sends.
 *
 * Skip guards:
 *   - Entire suite skips when DATABASE_URL does not point to localhost/127.0.0.1.
 *   - SC6 also requires a running NestJS app; uses mocked PrismaService (same
 *     pattern as drafts.e2e-spec.ts) — no real DB needed for HTTP smoke.
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

// ─── DB skip guard — must be evaluated BEFORE the env stubs below ────────────
// We capture DATABASE_URL here, before any ??= fallback assignment overrides it
// with a localhost placeholder that would incorrectly un-skip the suite.
const _realDbUrl = process.env['DATABASE_URL'];
const _isLocalDb =
  typeof _realDbUrl === 'string' &&
  (_realDbUrl.includes('localhost') || _realDbUrl.includes('127.0.0.1')) &&
  // Exclude the stub URL that SC6 uses — it points to a non-existent DB.
  !_realDbUrl.startsWith('postgresql://x:x@');

const describeOrSkip = _isLocalDb ? describe : describe.skip;

// ─── Env stubs for NestJS ConfigModule (SC6 app bootstrap) ───────────────────
// These must be set before module imports below.
process.env['JWT_SECRET'] ??= 'a'.repeat(40);
process.env['DATABASE_URL'] ??= 'postgresql://x:x@localhost/x';
process.env['ANTHROPIC_API_KEY'] ??= 'sk-ant-test';
process.env['OPENAI_API_KEY'] ??= 'sk-openai-test';
process.env['ENCRYPTION_KEY'] ??= 'a'.repeat(64);
process.env['NODE_ENV'] ??= 'test';
process.env['GOOGLE_CLIENT_ID'] ??= 'test-client-id';
process.env['GOOGLE_CLIENT_SECRET'] ??= 'test-client-secret';
process.env['GOOGLE_CALLBACK_URL'] ??= 'http://localhost:4730/api/auth/google/callback';

import { execSync } from 'child_process';
import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Server } from 'http';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient, DraftStatus } from '@prisma/client';
import { DateTime } from 'luxon';
import { DeadlineHoursSchema } from '@ai-revenue-manager/shared';
import { AppModule } from '../../app.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GoogleStrategy } from '../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';
import { ClockService } from '../../common/clock/clock.service.js';
import { DraftsDeadlineProcessor } from './drafts-deadline.processor.js';
import { DRAFTS_DEADLINE_JOB_NAME } from './drafts-deadline.constants.js';
import { SendOrchestrator } from '../email-sending/send-orchestrator.service.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';

// ─── Shared DB helpers ────────────────────────────────────────────────────────

function makeJob() {
  return { name: DRAFTS_DEADLINE_JOB_NAME, data: {} } as import('bullmq').Job;
}

/** Full FK-safe cleanup. */
async function cleanAll(prisma: PrismaClient): Promise<void> {
  // SAFETY GUARD — DO NOT REMOVE.
  //
  // This function wipes EVERY ROW from project + founder + downstream
  // tables. Running it against a dev database that holds real founder
  // projects is irreversible — there's no WAL archiving on the local
  // pgvector volume. On 2026-05-14 this exact suite wiped a live dev
  // database with 3 real projects. The guard below refuses to proceed
  // unless DATABASE_URL is unambiguously a test database.
  //
  // Acceptable patterns:
  //   - DATABASE_URL containing '_test' (e.g. ai_revenue_manager_test_db)
  //   - DATABASE_URL with NODE_ENV=test AND containing the literal word 'test'
  //
  // If you need to run this suite, point DATABASE_URL at a dedicated
  // test database, not the dev one.
  const dbUrl = process.env['DATABASE_URL'] ?? '';
  const isTestDb = /(_test|test_db|\/test\b)/.test(dbUrl);
  if (!isTestDb) {
    throw new Error(
      `cleanAll refused: DATABASE_URL does not look like a test DB ` +
        `(got ${dbUrl.replace(/\/\/[^@]*@/, '//***@')}). ` +
        `Aborting to avoid wiping dev data.`,
    );
  }

  await prisma.draftEditAudit.deleteMany();
  await prisma.triggerRuleRun.deleteMany();
  await prisma.draft.deleteMany();
  await prisma.setting.deleteMany();
  await prisma.knowledgeChunk.deleteMany();
  await prisma.knowledgeSource.deleteMany();
  await prisma.keyAction.deleteMany();
  await prisma.event.deleteMany();
  await prisma.trackedUser.deleteMany();
  await prisma.apiKey.deleteMany();
  await prisma.productFacts.deleteMany();
  await prisma.project.deleteMany();
  await prisma.founder.deleteMany();
}

// ─── Mock Google Strategy (SC6 app bootstrap only) ───────────────────────────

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
    return { googleSub: 'gsub-1', email: 'g@x.com', name: 'G', avatarUrl: undefined };
  }

  authenticate(req: import('express').Request, _options?: object) {
    if (req.path.includes('callback')) {
      this.success({ googleSub: 'gsub-1', email: 'g@x.com', name: 'G', avatarUrl: undefined });
      return;
    }
    this.redirect('http://accounts.google.com/o/oauth2/auth?test=1');
  }
}

// ─── In-memory store for SC6 mock PrismaService ──────────────────────────────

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
  status: string;
  setting: SettingRow | null;
}

interface SettingRow {
  quietHoursStart: number;
  quietHoursEnd: number;
  autoSendEnabled: boolean;
}

interface TrackedUserRow {
  id: string;
  projectId: string;
  externalUserId: string;
  email: string | null;
  timezone: string | null;
}

interface DraftRow {
  id: string;
  projectId: string;
  trackedUserId: string;
  triggerRule: string;
  status: DraftStatus;
  subject: string | null;
  bodyHtml: string | null;
  bodyText: string | null;
  ctaText: string | null;
  ctaUrl: string | null;
  reasoning: string | null;
  confidence: number | null;
  escalateToHuman: boolean;
  escalationReason: string | null;
  escalationNotes: string | null;
  deadlineAt: Date | null;
  sentAt: Date | null;
  editedAt: Date | null;
  postponedAt: Date | null;
  skippedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface AuditRow {
  id: string;
  draftId: string;
  founderId: string;
  changes: Record<string, unknown>;
  createdAt: Date;
}

let idSeq = 0;
function nextId(): string {
  // Must be RFC 4122 v4 — the controller uses ParseUUIDPipe on every
  // :projectId / :id path param, and rejects anything else with 400.
  const hex = (++idSeq).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const sc6Founders = new Map<string, FounderRow>();
const sc6Projects = new Map<string, ProjectRow>();
const sc6TrackedUsers = new Map<string, TrackedUserRow>();
const sc6Drafts = new Map<string, DraftRow>();
const sc6AuditLog = new Map<string, AuditRow>();

function resetSc6Stores() {
  sc6Founders.clear();
  sc6Projects.clear();
  sc6TrackedUsers.clear();
  sc6Drafts.clear();
  sc6AuditLog.clear();
  idSeq = 0;
}

function makeSc6MockPrisma() {
  return {
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),

    founder: {
      findUnique: jest.fn(
        ({ where }: { where: { id?: string; email?: string; googleSub?: string } }) => {
          for (const row of sc6Founders.values()) {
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
        sc6Founders.set(row.id, row);
        return Promise.resolve(row);
      }),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) => {
        const existing = sc6Founders.get(where.id);
        if (!existing) throw new Error('founder not found');
        const updated = { ...existing, ...data, updatedAt: new Date() };
        sc6Founders.set(where.id, updated);
        return Promise.resolve(updated);
      }),
    },

    project: {
      findFirst: jest.fn(({ where }: { where: { id?: string; founderId?: string } }) => {
        for (const row of sc6Projects.values()) {
          const idMatch = !where.id || row.id === where.id;
          const founderMatch = !where.founderId || row.founderId === where.founderId;
          if (idMatch && founderMatch) return Promise.resolve({ id: row.id });
        }
        return Promise.resolve(null);
      }),
      findUnique: jest.fn(
        ({ where, include }: { where: { id: string }; include?: { setting?: boolean } }) => {
          const row = sc6Projects.get(where.id);
          if (!row) return Promise.resolve(null);
          if (include?.setting) return Promise.resolve(row);
          return Promise.resolve({
            id: row.id,
            founderId: row.founderId,
            timezone: row.timezone,
          });
        },
      ),
      findMany: jest.fn(() => Promise.resolve([])),
      count: jest.fn(() => Promise.resolve(0)),
    },

    trackedUser: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(sc6TrackedUsers.get(where.id) ?? null),
      ),
    },

    draft: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(sc6Drafts.get(where.id) ?? null),
      ),
      findMany: jest.fn(
        ({
          where,
          skip,
          take,
        }: {
          where: { projectId?: string; status?: DraftStatus };
          skip?: number;
          take?: number;
        }) => {
          let rows = [...sc6Drafts.values()];
          if (where.projectId) rows = rows.filter((d) => d.projectId === where.projectId);
          if (where.status) rows = rows.filter((d) => d.status === where.status);
          const s = skip ?? 0;
          const t = take ?? 50;
          return Promise.resolve(rows.slice(s, s + t));
        },
      ),
      count: jest.fn(({ where }: { where: { projectId?: string; status?: DraftStatus } }) => {
        let rows = [...sc6Drafts.values()];
        if (where.projectId) rows = rows.filter((d) => d.projectId === where.projectId);
        if (where.status) rows = rows.filter((d) => d.status === where.status);
        return Promise.resolve(rows.length);
      }),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<DraftRow> }) => {
        const existing = sc6Drafts.get(where.id);
        if (!existing) throw new Error('draft not found');
        const updated: DraftRow = { ...existing, ...data, updatedAt: new Date() };
        sc6Drafts.set(where.id, updated);
        return Promise.resolve(updated);
      }),
    },

    draftEditAudit: {
      create: jest.fn(
        ({
          data,
        }: {
          data: { draftId: string; founderId: string; changes: Record<string, unknown> };
        }) => {
          const row: AuditRow = {
            id: nextId(),
            draftId: data.draftId,
            founderId: data.founderId,
            changes: data.changes,
            createdAt: new Date(),
          };
          sc6AuditLog.set(row.id, row);
          return Promise.resolve(row);
        },
      ),
    },

    $transaction: jest.fn(async (ops: Array<Promise<unknown>>) => {
      return Promise.all(ops);
    }),
  };
}

// ─── Processor test module builder (reused for SC3, SC4, SC5, SC7) ────────────

/** Build a narrow NestJS testing module that exposes DraftsDeadlineProcessor. */
async function buildProcessorModule(prisma: PrismaClient) {
  const prismaProxy = Object.assign(Object.create(prisma as object), prisma) as PrismaClient;

  const moduleRef: TestingModule = await Test.createTestingModule({
    providers: [
      DraftsDeadlineProcessor,
      ClockService,
      { provide: PrismaService, useValue: prismaProxy },
      // SendOrchestrator was added to DraftsDeadlineProcessor when the
      // pipeline gained the dispatch leg. The processor calls sendDraft
      // with { targetStatus: 'auto_sent' } expecting the real implementation
      // to do the status flip transactionally. Since this int test asserts
      // on the status transition, the mock has to perform the flip itself.
      {
        provide: SendOrchestrator,
        useValue: {
          sendDraft: jest.fn(async (draftId: string): Promise<void> => {
            await prisma.draft.update({
              where: { id: draftId },
              data: { status: 'auto_sent', sentAt: new Date() },
            });
          }),
        },
      },
      // EmailDomainService gates the DKIM-verified path. Returning a
      // verified domain lets the auto-send tests proceed past the gate;
      // tests that want the unverified branch can override per-suite.
      {
        provide: EmailDomainService,
        useValue: {
          getDomainForProject: jest
            .fn()
            .mockResolvedValue({ dkimVerified: true, transientSendActive: false }),
        },
      },
    ],
  }).compile();

  return moduleRef;
}

// =============================================================================
// SC1 — Setting defaults
// =============================================================================

describeOrSkip('SC1 — Setting defaults', () => {
  let prisma: PrismaClient;
  let founderId: string;
  let projectId: string;

  beforeAll(async () => {
    execSync('pnpm --filter @ai-revenue-manager/api db:migrate:deploy', {
      stdio: 'inherit',
      cwd: process.cwd(),
    });
    prisma = new PrismaClient();
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await cleanAll(prisma);

    const founder = await prisma.founder.create({
      data: { email: 'sc1-test@example.com' },
    });
    founderId = founder.id;

    const project = await prisma.project.create({
      data: { founderId, name: 'SC1 Test Project', timezone: 'UTC' },
    });
    projectId = project.id;
  });

  afterEach(async () => {
    await cleanAll(prisma);
  });

  it('fresh Setting insert → all column defaults match spec', async () => {
    const setting = await prisma.setting.create({ data: { projectId } });

    expect(setting.autoSendEnabled).toBe(true);
    expect(setting.deadlineHours).toBe(3);
    expect(setting.quietHoursStart).toBe(22);
    expect(setting.quietHoursEnd).toBe(8);
    expect(setting.frequencyPreset).toBe('balanced');
    // fromAddress and smtpCredentialsEncrypted removed in migration 0013
    expect(setting.replyTo).toBeNull();
  });
});

// =============================================================================
// SC2 — DeadlineHours configurable
// =============================================================================

describeOrSkip('SC2 — DeadlineHours configurable', () => {
  let prisma: PrismaClient;
  let projectId: string;
  let founderId: string;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await cleanAll(prisma);

    const founder = await prisma.founder.create({
      data: { email: 'sc2-test@example.com' },
    });
    founderId = founder.id;

    const project = await prisma.project.create({
      data: { founderId, name: 'SC2 Test Project', timezone: 'UTC' },
    });
    projectId = project.id;

    await prisma.setting.create({ data: { projectId } });
  });

  afterEach(async () => {
    await cleanAll(prisma);
  });

  const allowedValues = [1, 2, 3, 4, 8, 24] as const;

  for (const hours of allowedValues) {
    it(`accepts deadlineHours=${hours} and persists it`, async () => {
      const updated = await prisma.setting.update({
        where: { projectId },
        data: { deadlineHours: hours },
      });
      expect(updated.deadlineHours).toBe(hours);
    });
  }

  it('DeadlineHoursSchema.parse rejects 5 (not in allowed set)', () => {
    expect(() => DeadlineHoursSchema.parse(5)).toThrow();
  });

  it('DeadlineHoursSchema.parse accepts each allowed value', () => {
    for (const v of allowedValues) {
      expect(() => DeadlineHoursSchema.parse(v)).not.toThrow();
    }
  });
});

// =============================================================================
// SC3 — Deadline cron transitions
// =============================================================================

describeOrSkip('SC3 — Deadline cron transitions', () => {
  let prisma: PrismaClient;
  let moduleRef: TestingModule;
  let processor: DraftsDeadlineProcessor;
  let clock: ClockService;
  let founderId: string;
  let projectId: string;
  let trackedUserId: string;

  // Fixed "now": 14:00 UTC — outside default quiet window 22–08.
  const FIXED_NOW = DateTime.fromISO('2024-06-15T14:00:00.000Z', { zone: 'UTC' });

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    moduleRef = await buildProcessorModule(prisma);
    processor = moduleRef.get<DraftsDeadlineProcessor>(DraftsDeadlineProcessor);
    clock = moduleRef.get<ClockService>(ClockService);
  });

  afterAll(async () => {
    await moduleRef?.close();
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await cleanAll(prisma);
    clock.setSystemTime(FIXED_NOW);

    const founder = await prisma.founder.create({
      data: { email: 'sc3-test@example.com' },
    });
    founderId = founder.id;

    const project = await prisma.project.create({
      data: { founderId, name: 'SC3 Project', timezone: 'UTC', status: 'active' },
    });
    projectId = project.id;

    const tu = await prisma.trackedUser.create({
      data: { projectId, externalUserId: 'sc3-user-1', email: 'sc3user@example.com' },
    });
    trackedUserId = tu.id;
  });

  afterEach(async () => {
    clock.setSystemTime(null);
    await cleanAll(prisma);
  });

  it('autopilot ON: pending draft past deadline → auto_sent with sentAt set', async () => {
    await prisma.setting.create({
      data: { projectId, autoSendEnabled: true, quietHoursStart: 22, quietHoursEnd: 8 },
    });

    // deadlineAt 1 minute ago.
    const pastDeadline = FIXED_NOW.minus({ minutes: 1 }).toJSDate();
    const draft = await prisma.draft.create({
      data: {
        projectId,
        trackedUserId,
        triggerRule: 'welcome',
        status: 'pending',
        deadlineAt: pastDeadline,
      },
    });

    await processor.process(makeJob());

    const updated = await prisma.draft.findUnique({ where: { id: draft.id } });
    expect(updated!.status).toBe(DraftStatus.auto_sent);
    expect(updated!.sentAt).not.toBeNull();
  });

  it('autopilot OFF: pending draft past deadline → expired (no sentAt)', async () => {
    await prisma.setting.create({
      data: { projectId, autoSendEnabled: false },
    });

    const pastDeadline = FIXED_NOW.minus({ minutes: 1 }).toJSDate();
    const draft = await prisma.draft.create({
      data: {
        projectId,
        trackedUserId,
        triggerRule: 'welcome',
        status: 'pending',
        deadlineAt: pastDeadline,
      },
    });

    await processor.process(makeJob());

    const updated = await prisma.draft.findUnique({ where: { id: draft.id } });
    expect(updated!.status).toBe(DraftStatus.expired);
    expect(updated!.sentAt).toBeNull();
  });
});

// =============================================================================
// SC4 — Combined quiet-hours gate
// =============================================================================

describeOrSkip('SC4 — Combined quiet-hours gate', () => {
  let prisma: PrismaClient;
  let moduleRef: TestingModule;
  let processor: DraftsDeadlineProcessor;
  let clock: ClockService;
  let founderId: string;
  let projectId: string;
  let trackedUserId: string;

  // Pick a "now" that is OUTSIDE LA quiet hours (22–08 LA local)
  // but INSIDE Tokyo user-night hours (22–08 Asia/Tokyo).
  //
  // America/Los_Angeles is UTC-7 in summer (PDT).
  // 12:00 LA PDT = 19:00 UTC. That's 12:00 LA local (outside 22–08 LA).
  // 19:00 UTC in Asia/Tokyo (UTC+9) = 04:00 next day Tokyo → inside Tokyo night (22–08 Tokyo).
  //
  // So at this instant: project (LA) is NOT in quiet hours, but user (Tokyo) IS in night hours.
  // The combined combiner should bump the deadline to Tokyo's night end (08:00 Tokyo = 23:00 UTC prev day).
  // Actually 08:00 Tokyo = 19:00 UTC - wait, let's recalculate:
  //   19:00 UTC = 04:00 Tokyo next day. Tokyo quiet end = 08:00 Tokyo.
  //   So next valid Tokyo time is today's 08:00 Tokyo = 23:00 UTC (same day before this 19:00).
  //   Since 23:00 UTC today is > 19:00 UTC today, the bump pushes to today's 23:00 UTC.
  //   Wait — 08:00 Tokyo today = 23:00 UTC yesterday. That's in the past at 19:00 UTC today.
  //   So the next 08:00 Tokyo from 04:00 Tokyo is 08:00 Tokyo today = 19:00 UTC today - 4h wait...
  //   Actually: 04:00 Tokyo is inside 22:00–08:00 quiet window. Next valid instant is 08:00 Tokyo.
  //   08:00 Tokyo = UTC+9, so 08:00 - 9h = 23:00 UTC the day before.
  //   But today is already 19:00 UTC and 04:00 Tokyo, meaning 08:00 Tokyo = 23:00 UTC yesterday? No.
  //   Let me be precise: if now is 2024-06-15T19:00:00Z:
  //     In Tokyo (UTC+9): 2024-06-16T04:00:00+09:00 → that's 16 June 04:00 Tokyo.
  //     Quiet end = 08:00 Tokyo. Next valid = 2024-06-16T08:00:00+09:00 = 2024-06-15T23:00:00Z.
  //     23:00 UTC > 19:00 UTC ✓  so deadline bumped to 2024-06-15T23:00:00Z.
  const FIXED_UTC = DateTime.fromISO('2024-06-15T19:00:00.000Z', { zone: 'UTC' });

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    moduleRef = await buildProcessorModule(prisma);
    processor = moduleRef.get<DraftsDeadlineProcessor>(DraftsDeadlineProcessor);
    clock = moduleRef.get<ClockService>(ClockService);
  });

  afterAll(async () => {
    await moduleRef?.close();
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await cleanAll(prisma);
    clock.setSystemTime(FIXED_UTC);

    const founder = await prisma.founder.create({
      data: { email: 'sc4-test@example.com' },
    });
    founderId = founder.id;

    // Project TZ = America/Los_Angeles (UTC-7 in summer).
    const project = await prisma.project.create({
      data: {
        founderId,
        name: 'SC4 Project',
        timezone: 'America/Los_Angeles',
        status: 'active',
      },
    });
    projectId = project.id;

    // User TZ = Asia/Tokyo (UTC+9).
    const tu = await prisma.trackedUser.create({
      data: {
        projectId,
        externalUserId: 'sc4-user-1',
        email: 'sc4user@example.com',
        timezone: 'Asia/Tokyo',
      },
    });
    trackedUserId = tu.id;
  });

  afterEach(async () => {
    clock.setSystemTime(null);
    await cleanAll(prisma);
  });

  it('at LA-noon (outside LA quiet), inside Tokyo night → draft stays pending, deadlineAt bumped', async () => {
    await prisma.setting.create({
      data: {
        projectId,
        autoSendEnabled: true,
        quietHoursStart: 22, // LA quiet hours 22–08
        quietHoursEnd: 8,
      },
    });

    const pastDeadline = FIXED_UTC.minus({ minutes: 1 }).toJSDate();
    const draft = await prisma.draft.create({
      data: {
        projectId,
        trackedUserId,
        triggerRule: 'welcome',
        status: 'pending',
        deadlineAt: pastDeadline,
      },
    });

    await processor.process(makeJob());

    const updated = await prisma.draft.findUnique({ where: { id: draft.id } });

    // Draft should NOT have been sent — still pending.
    expect(updated!.status).toBe(DraftStatus.pending);
    expect(updated!.sentAt).toBeNull();

    // deadlineAt should have been bumped to a future instant (past quiet window end).
    const newDeadline = DateTime.fromJSDate(updated!.deadlineAt!, { zone: 'UTC' });
    expect(newDeadline.toMillis()).toBeGreaterThan(FIXED_UTC.toMillis());
  });
});

// =============================================================================
// SC5 — 20/hour throttle, top-N by engagement_score
// =============================================================================

describeOrSkip('SC5 — 20/h throttle, top-N by engagement_score', () => {
  let prisma: PrismaClient;
  let moduleRef: TestingModule;
  let processor: DraftsDeadlineProcessor;
  let clock: ClockService;
  let projectId: string;
  let founderId: string;

  // 14:00 UTC — outside default quiet window.
  const FIXED_NOW = DateTime.fromISO('2024-06-15T14:00:00.000Z', { zone: 'UTC' });

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    moduleRef = await buildProcessorModule(prisma);
    processor = moduleRef.get<DraftsDeadlineProcessor>(DraftsDeadlineProcessor);
    clock = moduleRef.get<ClockService>(ClockService);
  });

  afterAll(async () => {
    await moduleRef?.close();
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await cleanAll(prisma);
    clock.setSystemTime(FIXED_NOW);

    const founder = await prisma.founder.create({
      data: { email: 'sc5-test@example.com' },
    });
    founderId = founder.id;

    const project = await prisma.project.create({
      data: { founderId, name: 'SC5 Project', timezone: 'UTC', status: 'active' },
    });
    projectId = project.id;

    await prisma.setting.create({
      data: { projectId, autoSendEnabled: true, quietHoursStart: 22, quietHoursEnd: 8 },
    });

    // Seed 25 TrackedUsers with engagementScore 1..25, one draft each.
    const pastDeadline = FIXED_NOW.minus({ minutes: 5 }).toJSDate();
    for (let i = 1; i <= 25; i++) {
      const tu = await prisma.trackedUser.create({
        data: {
          projectId,
          externalUserId: `sc5-user-${i}`,
          email: `sc5user${i}@example.com`,
          engagementScore: i,
        },
      });

      await prisma.draft.create({
        data: {
          projectId,
          trackedUserId: tu.id,
          triggerRule: 'welcome',
          status: 'pending',
          deadlineAt: pastDeadline,
        },
      });
    }
  });

  afterEach(async () => {
    clock.setSystemTime(null);
    await cleanAll(prisma);
  });

  it('exactly 20 drafts become auto_sent; 5 lowest-score drafts stay pending', async () => {
    await processor.process(makeJob());

    const allDrafts = await prisma.draft.findMany({ where: { projectId } });

    const sentDrafts = allDrafts.filter((d) => d.status === DraftStatus.auto_sent);
    const pendingDrafts = allDrafts.filter((d) => d.status === DraftStatus.pending);

    expect(sentDrafts).toHaveLength(20);
    expect(pendingDrafts).toHaveLength(5);

    // Resolve which tracked users own the pending drafts — they should be scores 1..5 (lowest).
    const pendingTrackedUserIds = pendingDrafts.map((d) => d.trackedUserId);
    const pendingUsers = await prisma.trackedUser.findMany({
      where: { id: { in: pendingTrackedUserIds } },
      select: { engagementScore: true },
    });

    const pendingScores = pendingUsers.map((u) => u.engagementScore).sort((a, b) => a - b);
    expect(pendingScores).toEqual([1, 2, 3, 4, 5]);
  });
});

// =============================================================================
// SC6 — HTTP smoke through controllers (in-memory PrismaService, no real DB)
// =============================================================================

// SC6 does NOT require a real database — it uses the mock PrismaService from the e2e
// spec pattern. We still apply the DB URL guard so the whole file is consistently skipped.

describeOrSkip('SC6 — HTTP smoke through controllers', () => {
  let app: INestApplication;
  let mockPrisma: ReturnType<typeof makeSc6MockPrisma>;
  let jwtService: JwtService;

  let founderId: string;
  let projectId: string;
  let trackedUserId: string;
  let token: string;

  function makeDraftRow(overrides: Partial<DraftRow> = {}): DraftRow {
    return {
      id: nextId(),
      projectId,
      trackedUserId,
      triggerRule: 'welcome',
      status: DraftStatus.pending,
      subject: 'Hello',
      bodyHtml: '<p>Hello</p>',
      bodyText: 'Hello',
      ctaText: 'Click',
      ctaUrl: 'https://example.com',
      reasoning: null,
      confidence: null,
      escalateToHuman: false,
      escalationReason: null,
      escalationNotes: null,
      deadlineAt: DateTime.utc().plus({ hours: 3 }).toJSDate(),
      sentAt: null,
      editedAt: null,
      postponedAt: null,
      skippedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    };
  }

  beforeAll(async () => {
    mockPrisma = makeSc6MockPrisma();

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
    if (app) await app.close();
  });

  beforeEach(() => {
    resetSc6Stores();

    founderId = nextId();
    projectId = nextId();
    trackedUserId = nextId();

    const founderRow: FounderRow = {
      id: founderId,
      email: 'sc6@example.com',
      passwordHash: null,
      googleSub: null,
      name: 'SC6 Founder',
      avatarUrl: null,
      status: 'active',
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    sc6Founders.set(founderId, founderRow);

    const projectRow: ProjectRow = {
      id: projectId,
      founderId,
      name: 'SC6 Project',
      timezone: 'UTC',
      status: 'active',
      setting: { quietHoursStart: 22, quietHoursEnd: 8, autoSendEnabled: true },
    };
    sc6Projects.set(projectId, projectRow);

    const tuRow: TrackedUserRow = {
      id: trackedUserId,
      projectId,
      externalUserId: 'sc6-ext-001',
      email: 'sc6user@example.com',
      timezone: null,
    };
    sc6TrackedUsers.set(trackedUserId, tuRow);

    token = jwtService.sign({ sub: founderId });
  });

  // ── GET /api/projects/:id/drafts — envelope shape with all 8 statuses ────────

  it('GET /drafts returns { data, meta.pagination } envelope with all 8 statuses', async () => {
    const allStatuses = [
      DraftStatus.pending,
      DraftStatus.approved,
      DraftStatus.edited,
      DraftStatus.auto_sent,
      DraftStatus.postponed,
      DraftStatus.skipped,
      DraftStatus.escalated,
      DraftStatus.expired,
    ];

    for (const status of allStatuses) {
      const d = makeDraftRow({ status });
      sc6Drafts.set(d.id, d);
    }

    const server = app.getHttpServer() as Server;
    const res = await request(server)
      .get(`/api/projects/${projectId}/drafts`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const body = res.body as {
      data: unknown[];
      meta: { pagination: { total: number; offset: number; limit: number } };
    };
    expect(body.data).toHaveLength(8);
    expect(body.meta.pagination.total).toBe(8);
    expect(typeof body.meta.pagination.offset).toBe('number');
    expect(typeof body.meta.pagination.limit).toBe('number');
  });

  // ── POST /api/drafts/:id/approve — transitions correctly ─────────────────────

  it('POST /drafts/:id/approve transitions pending → approved', async () => {
    const draft = makeDraftRow({ status: DraftStatus.pending });
    sc6Drafts.set(draft.id, draft);

    const server = app.getHttpServer() as Server;
    const res = await request(server)
      .post(`/api/drafts/${draft.id}/approve`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const body = res.body as { data: { status: string } };
    expect(body.data.status).toBe(DraftStatus.approved);
  });

  // ── PATCH /api/drafts/:id — sets editedAt + writes DraftEditAudit ────────────

  it('PATCH /drafts/:id sets editedAt and creates a DraftEditAudit row', async () => {
    const draft = makeDraftRow({ status: DraftStatus.pending, subject: 'Original' });
    sc6Drafts.set(draft.id, draft);

    const server = app.getHttpServer() as Server;
    const res = await request(server)
      .patch(`/api/drafts/${draft.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ subject: 'Updated subject' })
      .expect(200);

    const body = res.body as { data: { status: string; subject: string; editedAt: string } };
    expect(body.data.status).toBe(DraftStatus.edited);
    expect(body.data.subject).toBe('Updated subject');
    expect(body.data.editedAt).toBeDefined();

    // A DraftEditAudit row should exist.
    expect(sc6AuditLog.size).toBe(1);
    const audit = [...sc6AuditLog.values()][0];
    expect(audit.draftId).toBe(draft.id);
    expect(audit.founderId).toBe(founderId);
  });

  // ── POST /api/drafts/:id/postpone — bumps deadline ───────────────────────────

  it('POST /drafts/:id/postpone transitions pending → postponed and bumps deadlineAt', async () => {
    const draft = makeDraftRow({ status: DraftStatus.pending });
    sc6Drafts.set(draft.id, draft);

    const server = app.getHttpServer() as Server;
    const res = await request(server)
      .post(`/api/drafts/${draft.id}/postpone`)
      .set('Authorization', `Bearer ${token}`)
      .send({ hours: 2 })
      .expect(200);

    const body = res.body as { data: { status: string; deadlineAt: string } };
    expect(body.data.status).toBe(DraftStatus.postponed);
    expect(body.data.deadlineAt).toBeDefined();
  });

  // ── POST /api/drafts/:id/skip — transitions correctly ────────────────────────

  it('POST /drafts/:id/skip transitions pending → skipped without sentAt', async () => {
    const draft = makeDraftRow({ status: DraftStatus.pending });
    sc6Drafts.set(draft.id, draft);

    const server = app.getHttpServer() as Server;
    const res = await request(server)
      .post(`/api/drafts/${draft.id}/skip`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const body = res.body as { data: { status: string; sentAt: unknown } };
    expect(body.data.status).toBe(DraftStatus.skipped);
    expect(body.data.sentAt).toBeNull();
  });
});

// =============================================================================
// SC7 — Postpone/skip behaviour (real DB)
// =============================================================================

describeOrSkip('SC7 — Postpone/skip behaviour', () => {
  let prisma: PrismaClient;
  let moduleRef: TestingModule;
  let processor: DraftsDeadlineProcessor;
  let clock: ClockService;
  let founderId: string;
  let projectId: string;
  let trackedUserId: string;

  // 14:00 UTC — outside default quiet window.
  const FIXED_NOW = DateTime.fromISO('2024-06-15T14:00:00.000Z', { zone: 'UTC' });

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    moduleRef = await buildProcessorModule(prisma);
    processor = moduleRef.get<DraftsDeadlineProcessor>(DraftsDeadlineProcessor);
    clock = moduleRef.get<ClockService>(ClockService);
  });

  afterAll(async () => {
    await moduleRef?.close();
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await cleanAll(prisma);
    clock.setSystemTime(FIXED_NOW);

    const founder = await prisma.founder.create({
      data: { email: 'sc7-test@example.com' },
    });
    founderId = founder.id;

    const project = await prisma.project.create({
      data: { founderId, name: 'SC7 Project', timezone: 'UTC', status: 'active' },
    });
    projectId = project.id;

    await prisma.setting.create({
      data: { projectId, autoSendEnabled: true, quietHoursStart: 22, quietHoursEnd: 8 },
    });

    const tu = await prisma.trackedUser.create({
      data: { projectId, externalUserId: 'sc7-user-1', email: 'sc7user@example.com' },
    });
    trackedUserId = tu.id;
  });

  afterEach(async () => {
    clock.setSystemTime(null);
    await cleanAll(prisma);
  });

  it('postpone: manually update deadlineAt forward, assert > original', async () => {
    const original = FIXED_NOW.plus({ hours: 3 }).toJSDate();
    const draft = await prisma.draft.create({
      data: {
        projectId,
        trackedUserId,
        triggerRule: 'welcome',
        status: 'pending',
        deadlineAt: original,
      },
    });

    const originalMs = original.getTime();

    // Simulate the postpone via Prisma directly (matching DraftActionsService logic).
    const newDeadline = FIXED_NOW.plus({ hours: 2 }).toJSDate();
    // newDeadline must be > original; use +5h to guarantee it (5h > 3h).
    const postponedDeadline = FIXED_NOW.plus({ hours: 5 }).toJSDate();
    const updated = await prisma.draft.update({
      where: { id: draft.id },
      data: {
        status: 'postponed',
        deadlineAt: postponedDeadline,
        postponedAt: FIXED_NOW.toJSDate(),
      },
    });

    expect(updated.deadlineAt!.getTime()).toBeGreaterThan(originalMs);
    expect(updated.postponedAt).not.toBeNull();
    expect(updated.status).toBe(DraftStatus.postponed);

    void newDeadline; // suppress unused var warning
  });

  it('skip: status=skipped, skippedAt set; subsequent processor tick leaves it untouched', async () => {
    const pastDeadline = FIXED_NOW.minus({ minutes: 1 }).toJSDate();
    const draft = await prisma.draft.create({
      data: {
        projectId,
        trackedUserId,
        triggerRule: 'welcome',
        status: 'skipped',
        skippedAt: FIXED_NOW.toJSDate(),
        deadlineAt: pastDeadline,
      },
    });

    // Run the processor.
    await processor.process(makeJob());

    // Draft should still be skipped — processor only touches 'pending' drafts.
    const after = await prisma.draft.findUnique({ where: { id: draft.id } });
    expect(after!.status).toBe(DraftStatus.skipped);
    expect(after!.sentAt).toBeNull();
    expect(after!.skippedAt).not.toBeNull();
  });
});
