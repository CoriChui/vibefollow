/**
 * SendOrchestrator integration tests.
 *
 * Uses an in-memory Map-based Prisma mock. Does NOT require a live PostgreSQL
 * or Redis instance. The Map-backed mock supports prisma.$transaction with a
 * callback (same pattern as suppression/webhooks.controller.int-spec.ts).
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { DraftStatus } from '@prisma/client';
import { SendOrchestrator } from './send-orchestrator.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { SuppressionService } from './suppression/suppression.service.js';
import { EmailRendererService } from './email-renderer.service.js';
import { EMAIL_SENDER } from './email-sender.port.js';
import { EmailSendLogRepository } from './hallucination-log/email-send-log.repository.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';
import { ConfigService } from '@nestjs/config';
import { UnsubscribeTokenService } from './unsubscribe/unsubscribe-token.service.js';
import { TemplateRendererService } from '../templates/template-renderer.service.js';

// ---------------------------------------------------------------------------
// In-memory store types
// ---------------------------------------------------------------------------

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
  // Relations (populated manually for tests)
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

// ---------------------------------------------------------------------------
// In-memory stores
// ---------------------------------------------------------------------------

let draftStore: Map<string, DraftRow>;
let logStore: Map<string, EmailSendLogRow>;

let idCounter = 0;
function nextId() {
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function resetStores() {
  draftStore = new Map();
  logStore = new Map();
  idCounter = 0;
}

// ---------------------------------------------------------------------------
// In-memory Prisma mock (supports $transaction callback)
// ---------------------------------------------------------------------------

function makeMockPrisma() {
  const self = {
    // SendOrchestrator reads Setting.avatarData/avatarUpdatedAt for the
    // signature avatar block. No avatar in this test → null is correct.
    setting: {
      findUnique: jest.fn().mockResolvedValue({ avatarData: null, avatarUpdatedAt: null }),
    },
    draft: {
      findUnique: jest.fn(
        ({ where, include }: { where: { id: string }; include?: Record<string, unknown> }) => {
          const row = draftStore.get(where.id);
          if (!row) return Promise.resolve(null);
          if (include) {
            // Return row with relations already attached (set during test setup).
            return Promise.resolve({ ...row });
          }
          // Status-only select
          return Promise.resolve({ status: row.status });
        },
      ),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<DraftRow> }) => {
        const row = draftStore.get(where.id);
        if (!row) return Promise.resolve(null);
        Object.assign(row, data);
        return Promise.resolve({ ...row });
      }),
    },
    emailSendLog: {
      findUnique: jest.fn(({ where }: { where: { draftId?: string; id?: string } }) => {
        if (where.draftId) {
          const found = Array.from(logStore.values()).find((r) => r.draftId === where.draftId);
          return Promise.resolve(found ?? null);
        }
        if (where.id) {
          return Promise.resolve(logStore.get(where.id) ?? null);
        }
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
        if (row) {
          logStore.delete(where.id);
        }
        return Promise.resolve(row ?? null);
      }),
      update: jest.fn(
        ({ where, data }: { where: { id: string }; data: Partial<EmailSendLogRow> }) => {
          const row = logStore.get(where.id);
          if (row) {
            Object.assign(row, data);
          }
          return Promise.resolve(row ?? null);
        },
      ),
    },
    project: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Test Project' }),
    },
    $transaction: jest.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
      // Pass `self` as the transaction client so in-memory mutations are shared.
      return cb(self);
    }),
  };
  return self;
}

// ---------------------------------------------------------------------------
// Test fixture helpers
// ---------------------------------------------------------------------------

function seedPendingDraft(id = 'draft-uuid-1', email = 'user@example.com'): DraftRow {
  const row: DraftRow = {
    id,
    projectId: 'project-uuid-1',
    trackedUserId: 'tu-uuid-1',
    triggerRule: 'welcome',
    status: DraftStatus.pending,
    subject: 'Welcome!',
    bodyHtml: '<p>Hi</p>',
    bodyText: 'Hi',
    reasoning: 'User signed up',
    confidence: 0.9,
    sentAt: null,
    skippedAt: null,
    deadlineAt: new Date('2024-06-15T13:00:00Z'),
    createdAt: new Date(),
    updatedAt: new Date(),
    trackedUser: {
      id: 'tu-uuid-1',
      projectId: 'project-uuid-1',
      externalUserId: 'ext-1',
      email,
      timezone: 'UTC',
      traits: {},
      lifecycleStage: 'signed_up',
      engagementScore: 50,
      manuallyDisabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastEventAt: null,
    },
    project: {
      id: 'project-uuid-1',
      founderId: 'founder-uuid-1',
      name: 'Test Project',
      timezone: 'UTC',
      status: 'active',
      createdAt: new Date(),
      updatedAt: new Date(),
      setting: null,
    },
  };
  draftStore.set(id, row);
  return row;
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('SendOrchestrator (integration)', () => {
  let orchestrator: SendOrchestrator;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let senderMock: { send: jest.Mock };
  let unsubTokenMock: { buildUnsubscribeUrl: jest.Mock };

  beforeEach(async () => {
    resetStores();

    mockPrisma = makeMockPrisma();
    senderMock = { send: jest.fn().mockResolvedValue({ messageId: 'msg-int-123' }) };
    unsubTokenMock = {
      buildUnsubscribeUrl: jest
        .fn()
        .mockReturnValue('https://example.com/api/unsubscribe/token-abc'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SendOrchestrator,
        EmailRendererService,
        EmailSendLogRepository,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: UnsubscribeTokenService, useValue: unsubTokenMock },
        {
          provide: SuppressionService,
          useValue: { isSuppressed: jest.fn().mockResolvedValue(false) },
        },
        {
          provide: EmailDomainService,
          useValue: {
            getDomainForProject: jest.fn().mockResolvedValue({
              id: 'domain-uuid-1',
              projectId: 'project-uuid-1',
              name: 'acme.io',
              dkimVerified: true,
              transientSendActive: false,
            }),
          },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('send.vibefollow.com') },
        },
        { provide: EMAIL_SENDER, useValue: senderMock },
        // TemplateRendererService: default returns null (flag off) so legacy path used.
        {
          provide: TemplateRendererService,
          useValue: { compileDraft: jest.fn().mockResolvedValue(null) },
        },
      ],
    }).compile();

    orchestrator = module.get<SendOrchestrator>(SendOrchestrator);
  });

  // ── Case 1: Full happy path ───────────────────────────────────────────────

  describe('full happy path', () => {
    it('creates EmailSendLog row AND updates draft status in the store; email message has RFC 8058 headers', async () => {
      seedPendingDraft();

      const result = await orchestrator.sendDraft('draft-uuid-1');

      expect(result).toEqual({ skipped: false, messageId: 'msg-int-123' });

      // EmailSendLog row should exist in the store.
      const logRow = Array.from(logStore.values()).find((r) => r.draftId === 'draft-uuid-1');
      expect(logRow).toBeDefined();
      expect(logRow?.status).toBe('sent');
      // providerMessageId must be persisted from the sender's returned value.
      expect(logRow?.providerMessageId).toBe('msg-int-123');

      // Draft status should be 'auto_sent' in the store.
      const draft = draftStore.get('draft-uuid-1');
      expect(draft?.status).toBe(DraftStatus.auto_sent);

      // Sender was called with the correct message.
      expect(senderMock.send).toHaveBeenCalledTimes(1);
      // Verify RFC 8058 headers and unsubscribe footer in the sent message.
      // Use lastCall for safe access without unsafe-member-access lint error.
      const lastCallArg = senderMock.send.mock.lastCall as
        | [{ headers: Record<string, string>; html: string; text: string }]
        | undefined;
      expect(lastCallArg).toBeDefined();
      if (lastCallArg) {
        expect(lastCallArg[0].headers['List-Unsubscribe']).toContain('http');
        expect(lastCallArg[0].headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
        expect(lastCallArg[0].html).toContain('Unsubscribe');
        expect(lastCallArg[0].text).toContain('Unsubscribe');
      }
    });
  });

  // ── Case 2: Sender failure → compensation ────────────────────────────────

  describe('sender failure', () => {
    it('removes EmailSendLog and reverts draft status to pending on send failure', async () => {
      seedPendingDraft();
      // SendOrchestrator only compensates for DEFINITE-reject errors (the
      // 4xx / auth / inactive-recipient family). Ambiguous errors like a
      // generic 'SMTP timeout' leave the log in place so a reconciliation
      // job can query Postmark — compensating would risk duplicate sends.
      // Use PostmarkInactiveRecipientError to exercise the compensation
      // path the test was written for.
      const { PostmarkInactiveRecipientError } =
        await import('../email-domains/clients/postmark-error.js');
      senderMock.send.mockRejectedValue(new PostmarkInactiveRecipientError('user@example.com'));

      await expect(orchestrator.sendDraft('draft-uuid-1')).rejects.toThrow(
        PostmarkInactiveRecipientError,
      );

      // EmailSendLog row should have been deleted (compensation).
      const logRow = Array.from(logStore.values()).find((r) => r.draftId === 'draft-uuid-1');
      expect(logRow).toBeUndefined();

      // Draft status should be reverted to 'pending'.
      const draft = draftStore.get('draft-uuid-1');
      expect(draft?.status).toBe(DraftStatus.pending);
    });
  });

  // ── Case 3: Deadline-processor wiring ────────────────────────────────────

  describe('deadline-processor wiring', () => {
    it('spy on sendDraft; DraftsDeadlineProcessor calls it for a due draft', async () => {
      // Import processor after module compile to avoid circular issues.
      const { DraftsDeadlineProcessor } = await import('../drafts/drafts-deadline.processor.js');
      const { ClockService } = await import('../../common/clock/clock.service.js');
      const { DRAFTS_DEADLINE_JOB_NAME } = await import('../drafts/drafts-deadline.constants.js');
      const { DateTime } = await import('luxon');

      const FIXED_NOW = new Date('2024-06-15T14:00:00.000Z');

      const prismaMockForProcessor = {
        project: {
          findMany: jest.fn().mockResolvedValue([{ id: 'proj-1', timezone: 'UTC' }]),
        },
        setting: {
          findUnique: jest.fn().mockResolvedValue({
            autoSendEnabled: true,
            quietHoursStart: 22,
            quietHoursEnd: 8,
          }),
        },
        draft: {
          count: jest.fn().mockResolvedValue(0),
          update: jest.fn().mockResolvedValue({}),
        },
        $queryRaw: jest.fn().mockResolvedValue([
          {
            id: 'draft-processor-1',
            deadline_at: new Date('2024-06-15T13:00:00Z'),
            tracked_user_id: 'tu-1',
            user_timezone: 'UTC',
          },
        ]),
      };

      const sendDraftSpy = jest
        .spyOn(orchestrator, 'sendDraft')
        .mockResolvedValue({ skipped: false, messageId: 'spy-msg' });

      const processorModule: TestingModule = await Test.createTestingModule({
        providers: [
          DraftsDeadlineProcessor,
          ClockService,
          { provide: PrismaService, useValue: prismaMockForProcessor },
          { provide: SendOrchestrator, useValue: orchestrator },
          // DraftsDeadlineProcessor's DKIM-gate calls
          // EmailDomainService.getDomainForProject — provide a verified
          // domain so the gate doesn't defer drafts before the processor
          // gets to sendDraft.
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

      const processor =
        processorModule.get<InstanceType<typeof DraftsDeadlineProcessor>>(DraftsDeadlineProcessor);
      const clock = processorModule.get<InstanceType<typeof ClockService>>(ClockService);
      clock.setSystemTime(DateTime.fromJSDate(FIXED_NOW, { zone: 'UTC' }));

      await processor.process({
        name: DRAFTS_DEADLINE_JOB_NAME,
        data: {},
      } as import('bullmq').Job);

      expect(sendDraftSpy).toHaveBeenCalledTimes(1);
      expect(sendDraftSpy).toHaveBeenCalledWith('draft-processor-1', { targetStatus: 'auto_sent' });

      clock.setSystemTime(null);
    });
  });
});
