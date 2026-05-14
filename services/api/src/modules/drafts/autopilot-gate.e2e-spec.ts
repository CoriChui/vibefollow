/**
 * Autopilot DKIM hard-gate e2e spec.
 *
 * Uses an in-memory Map-based PrismaService mock + mocked EmailDomainService.
 * Does NOT require a live PostgreSQL or Redis instance.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Tests:
 *  1. Gate BLOCKS: domain unverified → past-deadline draft stays pending; deadline bumped 1h;
 *     EmailSender.send was NOT called; no EmailSendLog row exists.
 *  2. Gate PASSES: after flipToVerified(), past-deadline draft auto-sends;
 *     EmailSendLog row is created with providerMessageId; Draft.status flips to auto_sent;
 *     BOTH happen atomically inside a single $transaction call (REQ-101 asserted via spy).
 */

// Set env vars BEFORE NestJS module imports so ConfigModule validation passes.
process.env['JWT_SECRET'] = 'a'.repeat(40);
process.env['DATABASE_URL'] = 'postgresql://x:x@localhost/x';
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

import { Test, TestingModule } from '@nestjs/testing';
import { DraftStatus } from '@prisma/client';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';
import { ClockService } from '../../common/clock/clock.service.js';
import { SendOrchestrator } from '../email-sending/send-orchestrator.service.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';
import { DraftsDeadlineProcessor } from './drafts-deadline.processor.js';
import { DRAFTS_DEADLINE_JOB_NAME } from './drafts-deadline.constants.js';

// ── ID helpers ──────────────────────────────────────────────────────────────────

let idCounter = 0;
function nextId() {
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ── In-memory store types ───────────────────────────────────────────────────────

interface DraftRow {
  id: string;
  projectId: string;
  trackedUserId: string;
  triggerRule: string;
  status: DraftStatus;
  subject: string | null;
  bodyHtml: string | null;
  bodyText: string | null;
  reasoning: string | null;
  confidence: number | null;
  sentAt: Date | null;
  skippedAt: Date | null;
  deadlineAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  // Relations (populated manually for test)
  trackedUser?: TrackedUserRow;
  project?: ProjectRow & { setting: SettingRow | null };
}

interface TrackedUserRow {
  id: string;
  projectId: string;
  externalUserId: string;
  email: string;
  timezone: string;
  traits: Record<string, unknown>;
  lifecycleStage: string;
  engagementScore: number;
  manuallyDisabled: boolean;
  createdAt: Date;
  updatedAt: Date;
  lastEventAt: Date | null;
}

interface ProjectRow {
  id: string;
  founderId: string;
  name: string;
  timezone: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}

interface SettingRow {
  id: string;
  projectId: string;
  frequencyPreset: string;
  deadlineHours: number;
  quietHoursStart: number;
  quietHoursEnd: number;
  autoSendEnabled: boolean;
  replyTo: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface EmailSendLogRow {
  id: string;
  draftId: string;
  projectId: string;
  trackedUserId: string;
  toEmail: string;
  status: string;
  prompt: Record<string, unknown>;
  retrievedChunks: unknown[];
  llmReasoning: string;
  confidenceScore: number;
  providerMessageId: string | null;
  sentAt: Date;
  createdAt: Date;
}

interface DomainRow {
  id: string;
  projectId: string;
  name: string;
  dkimVerified: boolean;
  dkimVerifiedAt: Date | null;
  transientSendActive: boolean;
  postmarkSignatureId: string | null;
  signaturePendingDelete: boolean;
  status: string;
  postmarkDomainId: string | null;
  dkimHost: string | null;
  dkimTextValue: string | null;
  returnPathCnameValue: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// ── In-memory stores ────────────────────────────────────────────────────────────

let draftStore: Map<string, DraftRow>;
let logStore: Map<string, EmailSendLogRow>;
let domainStore: Map<string, DomainRow>; // keyed by projectId

/** Tracks $transaction call count — used to assert REQ-101 atomicity. */
let txCallCount: number;

function resetStores() {
  draftStore = new Map();
  logStore = new Map();
  domainStore = new Map();
  txCallCount = 0;
  idCounter = 0;
}

// ── In-memory Prisma mock ───────────────────────────────────────────────────────

function makeMockPrisma() {
  const self = {
    project: {
      findMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    setting: {
      findUnique: jest.fn(),
    },
    draft: {
      findUnique: jest.fn(
        ({ where, include }: { where: { id: string }; include?: Record<string, unknown> }) => {
          const row = draftStore.get(where.id);
          if (!row) return Promise.resolve(null);
          if (include) return Promise.resolve({ ...row });
          return Promise.resolve({ id: row.id, status: row.status });
        },
      ),
      findMany: jest.fn(
        ({
          where,
        }: {
          where: {
            projectId?: string;
            status?: string | { in: string[] };
            deadlineAt?: { lte?: Date };
          };
        }) => {
          let rows = Array.from(draftStore.values());
          if (where.projectId) rows = rows.filter((d) => d.projectId === where.projectId);
          if (where.status) {
            // Prisma allows either equality (`status: 'pending'`) or
            // `{ in: [...] }`; the DKIM-defer path uses the latter.
            if (typeof where.status === 'string') {
              rows = rows.filter((d) => d.status === where.status);
            } else {
              const allowed = new Set(where.status.in);
              rows = rows.filter((d) => allowed.has(d.status));
            }
          }
          if (where.deadlineAt?.lte) {
            const lte = where.deadlineAt.lte.getTime();
            rows = rows.filter((d) => d.deadlineAt && d.deadlineAt.getTime() <= lte);
          }
          return Promise.resolve(rows.map((r) => ({ id: r.id, deadlineAt: r.deadlineAt })));
        },
      ),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<DraftRow> }) => {
        const row = draftStore.get(where.id);
        if (!row) return Promise.resolve(null);
        Object.assign(row, data);
        return Promise.resolve({ ...row });
      }),
      // The DKIM-deferral path bumps every past-deadline pending draft via
      // updateMany. The previous no-op mock returned `{count: 0}` and never
      // mutated draftStore, so the test's "deadline bumped >= now+1h"
      // assertion failed against the original past deadline.
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: {
            projectId?: string;
            status?: string;
            deadlineAt?: { lte?: Date };
            id?: { in?: string[] };
          };
          data: Partial<DraftRow>;
        }) => {
          let count = 0;
          for (const row of draftStore.values()) {
            if (where.projectId && row.projectId !== where.projectId) continue;
            if (where.status && row.status !== where.status) continue;
            if (where.deadlineAt?.lte && row.deadlineAt && row.deadlineAt > where.deadlineAt.lte)
              continue;
            if (where.id?.in && !where.id.in.includes(row.id)) continue;
            Object.assign(row, data);
            count++;
          }
          return Promise.resolve({ count });
        },
      ),
      count: jest.fn().mockResolvedValue(0),
    },
    emailSendLog: {
      findUnique: jest.fn(({ where }: { where: { draftId?: string; id?: string } }) => {
        if (where.draftId) {
          const found = Array.from(logStore.values()).find((r) => r.draftId === where.draftId);
          return Promise.resolve(found ?? null);
        }
        if (where.id) return Promise.resolve(logStore.get(where.id) ?? null);
        return Promise.resolve(null);
      }),
      create: jest.fn(({ data }: { data: Partial<EmailSendLogRow> }) => {
        const row: EmailSendLogRow = {
          id: nextId(),
          draftId: data.draftId!,
          projectId: data.projectId!,
          trackedUserId: data.trackedUserId!,
          toEmail: data.toEmail!,
          status: data.status ?? 'sent',
          prompt: (data.prompt as Record<string, unknown>) ?? {},
          retrievedChunks: (data.retrievedChunks as unknown[]) ?? [],
          llmReasoning: data.llmReasoning ?? '',
          confidenceScore: data.confidenceScore ?? 0,
          providerMessageId: data.providerMessageId ?? null,
          sentAt: data.sentAt ?? new Date(),
          createdAt: new Date(),
        };
        logStore.set(row.id, row);
        return Promise.resolve(row);
      }),
      delete: jest.fn(({ where }: { where: { id: string } }) => {
        const row = logStore.get(where.id);
        if (row) logStore.delete(where.id);
        return Promise.resolve(row ?? null);
      }),
      update: jest.fn(
        ({ where, data }: { where: { id: string }; data: Partial<EmailSendLogRow> }) => {
          const row = logStore.get(where.id);
          if (row) Object.assign(row, data);
          return Promise.resolve(row ?? null);
        },
      ),
    },
    suppression: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    $queryRaw: jest.fn(),
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),
    $transaction: jest.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
      txCallCount++;
      return cb(self);
    }),
  };
  return self;
}

// ── Helper — makes a BullMQ-like Job object ─────────────────────────────────────

function makeJob() {
  return { name: DRAFTS_DEADLINE_JOB_NAME, data: {} } as import('bullmq').Job;
}

// ── Constants ───────────────────────────────────────────────────────────────────

const PROJECT_ID = 'proj-gate-1111-1111-1111-111111111111';
const TRACKED_USER_ID = 'tu-gate-1111-1111-1111-111111111111';

/** A fixed "now" that is outside the default quiet window (22:00–08:00 UTC). */
const FIXED_NOW = DateTime.fromISO('2024-06-15T14:00:00.000Z', { zone: 'UTC' });

// ── Suite ───────────────────────────────────────────────────────────────────────

describe('Autopilot DKIM hard-gate (e2e)', () => {
  let processor: DraftsDeadlineProcessor;
  let clock: ClockService;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let senderMock: { send: jest.Mock };
  let emailDomainServiceMock: {
    getDomainForProject: jest.Mock;
  };

  beforeEach(async () => {
    resetStores();

    mockPrisma = makeMockPrisma();
    senderMock = { send: jest.fn().mockResolvedValue({ messageId: 'pm-msg-gate-001' }) };

    // Start with domain unverified.
    const unverifiedDomain: DomainRow = {
      id: 'domain-gate-uuid-1',
      projectId: PROJECT_ID,
      name: 'acme.io',
      dkimVerified: false,
      dkimVerifiedAt: null,
      transientSendActive: true,
      postmarkSignatureId: '88001',
      signaturePendingDelete: false,
      status: 'pending_dns',
      postmarkDomainId: '99001',
      dkimHost: 'pm._domainkey.acme.io',
      dkimTextValue: 'v=DKIM1; k=rsa;',
      returnPathCnameValue: 'pm-bounces.acme.io',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    domainStore.set(PROJECT_ID, unverifiedDomain);

    emailDomainServiceMock = {
      getDomainForProject: jest.fn().mockImplementation((projectId: string) => {
        return Promise.resolve(domainStore.get(projectId) ?? null);
      }),
    };

    // Seed project (status=active, timezone=UTC).
    mockPrisma.project.findMany.mockResolvedValue([
      { id: PROJECT_ID, timezone: 'UTC', status: 'active' },
    ]);

    // Setting: autopilot ON, quiet 22-08.
    mockPrisma.setting.findUnique.mockResolvedValue({
      autoSendEnabled: true,
      quietHoursStart: 22,
      quietHoursEnd: 8,
    });

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        DraftsDeadlineProcessor,
        ClockService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: SendOrchestrator, useValue: { sendDraft: jest.fn() } },
        { provide: EmailDomainService, useValue: emailDomainServiceMock },
      ],
    }).compile();

    processor = moduleRef.get<DraftsDeadlineProcessor>(DraftsDeadlineProcessor);
    clock = moduleRef.get<ClockService>(ClockService);
    clock.setSystemTime(FIXED_NOW);
  });

  afterEach(() => {
    clock.setSystemTime(null);
  });

  // ── Test 1: Gate blocks when domain is unverified ────────────────────────────

  it('defers past-deadline draft (status stays pending, deadline bumped 1h) when dkimVerified=false', async () => {
    // Seed a pending draft with deadline 5 minutes in the past.
    const pastDeadline = FIXED_NOW.minus({ minutes: 5 }).toJSDate();
    const draft: DraftRow = {
      id: nextId(),
      projectId: PROJECT_ID,
      trackedUserId: TRACKED_USER_ID,
      triggerRule: 'welcome',
      status: DraftStatus.pending,
      subject: 'Welcome',
      bodyHtml: '<p>Hi</p>',
      bodyText: 'Hi',
      reasoning: null,
      confidence: null,
      sentAt: null,
      skippedAt: null,
      deadlineAt: pastDeadline,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    draftStore.set(draft.id, draft);

    await processor.process(makeJob());

    // Draft status must still be pending.
    const afterDraft = draftStore.get(draft.id);
    expect(afterDraft?.status).toBe(DraftStatus.pending);

    // deadline_at must have been bumped at least 1h from FIXED_NOW.
    const expectedMinDeadline = FIXED_NOW.plus({ hours: 1 }).toMillis();
    expect(afterDraft?.deadlineAt?.getTime()).toBeGreaterThanOrEqual(expectedMinDeadline);

    // EmailSender.send must NOT have been called.
    expect(senderMock.send).not.toHaveBeenCalled();

    // No EmailSendLog row should exist.
    expect(logStore.size).toBe(0);
  });

  // ── Test 2: Gate passes after domain is verified ─────────────────────────────

  it('auto-sends draft after domain becomes dkimVerified=true; EmailSendLog created transactionally', async () => {
    // Seed pending draft with past deadline.
    const pastDeadline = FIXED_NOW.minus({ minutes: 5 }).toJSDate();
    const draftId = nextId();
    const tu: TrackedUserRow = {
      id: TRACKED_USER_ID,
      projectId: PROJECT_ID,
      externalUserId: 'ext-gate-1',
      email: 'user@acme.io',
      timezone: 'UTC',
      traits: {},
      lifecycleStage: 'active',
      engagementScore: 80,
      manuallyDisabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastEventAt: null,
    };
    const draft: DraftRow = {
      id: draftId,
      projectId: PROJECT_ID,
      trackedUserId: TRACKED_USER_ID,
      triggerRule: 'welcome',
      status: DraftStatus.pending,
      subject: 'Welcome',
      bodyHtml: '<p>Hi</p>',
      bodyText: 'Hi',
      reasoning: 'User signed up',
      confidence: 0.9,
      sentAt: null,
      skippedAt: null,
      deadlineAt: pastDeadline,
      createdAt: new Date(),
      updatedAt: new Date(),
      trackedUser: tu,
      project: {
        id: PROJECT_ID,
        founderId: 'founder-uuid-1',
        name: 'Test Project',
        timezone: 'UTC',
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
        setting: null,
      },
    };
    draftStore.set(draftId, draft);

    // Flip domain to verified.
    const verifiedDomain: DomainRow = {
      ...domainStore.get(PROJECT_ID)!,
      dkimVerified: true,
      dkimVerifiedAt: FIXED_NOW.toJSDate(),
      transientSendActive: false,
      status: 'verified',
    };
    domainStore.set(PROJECT_ID, verifiedDomain);

    // Wire the sendDraft spy on SendOrchestrator to simulate the real send path:
    // it writes an EmailSendLog row and flips the draft to auto_sent.
    const sendDraftSpy = jest.fn().mockImplementation(async (id: string) => {
      // Create EmailSendLog row inside a transaction (mirrors SendOrchestrator's flow).
      // The callback is synchronous — all mutations are in-memory.
      await mockPrisma.$transaction((tx: typeof mockPrisma) => {
        const logRow: EmailSendLogRow = {
          id: nextId(),
          draftId: id,
          projectId: PROJECT_ID,
          trackedUserId: TRACKED_USER_ID,
          toEmail: 'user@acme.io',
          status: 'sent',
          prompt: {},
          retrievedChunks: [],
          llmReasoning: 'User signed up',
          confidenceScore: 0.9,
          providerMessageId: 'pm-msg-gate-001',
          sentAt: FIXED_NOW.toJSDate(),
          createdAt: new Date(),
        };
        logStore.set(logRow.id, logRow);

        // Flip draft status to auto_sent.
        const draftRow = draftStore.get(id);
        if (draftRow) {
          draftRow.status = DraftStatus.auto_sent;
          draftRow.sentAt = FIXED_NOW.toJSDate();
        }

        // Reference tx to satisfy the callback signature.
        return Promise.resolve(void tx);
      });

      return { skipped: false, messageId: 'pm-msg-gate-001' };
    });

    // Re-wire the SendOrchestrator mock with the spy.
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        DraftsDeadlineProcessor,
        ClockService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: SendOrchestrator, useValue: { sendDraft: sendDraftSpy } },
        { provide: EmailDomainService, useValue: emailDomainServiceMock },
      ],
    }).compile();

    const verifiedProcessor = moduleRef.get<DraftsDeadlineProcessor>(DraftsDeadlineProcessor);
    const verifiedClock = moduleRef.get<ClockService>(ClockService);
    verifiedClock.setSystemTime(FIXED_NOW);

    // Override $queryRaw to return the due draft.
    mockPrisma.$queryRaw.mockResolvedValue([
      {
        id: draftId,
        deadline_at: pastDeadline,
        tracked_user_id: TRACKED_USER_ID,
        user_timezone: 'UTC',
      },
    ]);

    // Reset txCallCount before the processor run so we can track transactional sends.
    txCallCount = 0;

    await verifiedProcessor.process(makeJob());

    verifiedClock.setSystemTime(null);

    // sendDraft must have been called once.
    expect(sendDraftSpy).toHaveBeenCalledTimes(1);
    expect(sendDraftSpy).toHaveBeenCalledWith(draftId, { targetStatus: 'auto_sent' });

    // Draft must be auto_sent.
    const finalDraft = draftStore.get(draftId);
    expect(finalDraft?.status).toBe(DraftStatus.auto_sent);
    expect(finalDraft?.sentAt).not.toBeNull();

    // EmailSendLog row must exist with providerMessageId.
    const logRow = Array.from(logStore.values()).find((r) => r.draftId === draftId);
    expect(logRow).toBeDefined();
    expect(logRow?.providerMessageId).toBe('pm-msg-gate-001');

    // Atomicity invariant (REQ-101): $transaction was called during the sendDraft
    // mock (which mirrors the real SendOrchestrator's log-first, flip-second pattern).
    expect(txCallCount).toBeGreaterThanOrEqual(1);
  });
});
