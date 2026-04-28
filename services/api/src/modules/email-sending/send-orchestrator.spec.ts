/**
 * SendOrchestrator unit tests.
 *
 * All external dependencies are mocked. Tests assert the orchestrator's
 * control-flow without touching the database or network.
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { DraftStatus } from '@prisma/client';
import { SendOrchestrator } from './send-orchestrator.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { SuppressionService } from './suppression/suppression.service.js';
import { EmailRendererService, EmailRendererError } from './email-renderer.service.js';
import { EMAIL_SENDER } from './email-sender.port.js';
import { EmailSendLogRepository } from './hallucination-log/email-send-log.repository.js';
import { SmtpTransportBuilder } from './smtp-transport-builder.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeDraft(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'draft-uuid-1',
    projectId: 'project-uuid-1',
    trackedUserId: 'tu-uuid-1',
    triggerRule: 'welcome',
    status: DraftStatus.pending,
    subject: 'Hello',
    bodyHtml: '<p>Hi</p>',
    bodyText: 'Hi',
    reasoning: 'User signed up',
    confidence: 0.9,
    deadlineAt: new Date('2024-06-15T14:00:00Z'),
    sentAt: null,
    skippedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    trackedUser: {
      id: 'tu-uuid-1',
      email: 'user@example.com',
      projectId: 'project-uuid-1',
      externalUserId: 'ext-1',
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
    ...overrides,
  };
}

function makeRenderedMessage() {
  return {
    message: {
      to: 'user@example.com',
      from: 'noreply@example.com',
      subject: 'Hello',
      html: '<p>Hi</p><p>Unsubscribe</p>',
      text: 'Hi\n\n--\nUnsubscribe: http://example.com/unsub\n',
      headers: {
        'List-Unsubscribe': '<http://example.com/unsub>',
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
      metadata: { projectId: 'project-uuid-1' },
    },
    hallucinationContext: {
      prompt: { messages: [] },
      retrievedChunks: [],
      llmReasoning: 'User signed up',
      confidenceScore: 0.9,
    },
  };
}

function makeLogRow(draftId = 'draft-uuid-1') {
  return {
    id: 'log-uuid-1',
    draftId,
    projectId: 'project-uuid-1',
    trackedUserId: 'tu-uuid-1',
    toEmail: 'user@example.com',
    status: 'sent',
    prompt: {},
    retrievedChunks: [],
    llmReasoning: '',
    confidenceScore: 0.9,
    providerMessageId: null,
    sentAt: new Date(),
    createdAt: new Date(),
  };
}

// ---------------------------------------------------------------------------
// Mock factories
// ---------------------------------------------------------------------------

function makePrismaMock() {
  const txFn = jest.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
    return cb(txClient);
  });

  const txClient = {
    draft: {
      update: jest.fn().mockResolvedValue({}),
    },
    emailSendLog: {
      delete: jest.fn().mockResolvedValue({}),
    },
  };

  return {
    draft: {
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    emailSendLog: {
      findUnique: jest.fn(),
      delete: jest.fn().mockResolvedValue({}),
    },
    $transaction: txFn,
    _txClient: txClient,
  };
}

function makeSuppressionMock() {
  return {
    isSuppressed: jest.fn().mockResolvedValue(false),
  };
}

function makeRendererMock() {
  return {
    render: jest.fn().mockReturnValue(makeRenderedMessage()),
  };
}

function makeLogRepoMock() {
  return {
    createWithinTransaction: jest.fn().mockResolvedValue(makeLogRow()),
    deleteById: jest.fn().mockResolvedValue(undefined),
    findByDraftId: jest.fn().mockResolvedValue(null),
    updateProviderMessageId: jest.fn().mockResolvedValue(undefined),
  };
}

function makeSenderMock() {
  return {
    send: jest.fn().mockResolvedValue({ messageId: 'msg-id-from-provider' }),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SendOrchestrator', () => {
  let orchestrator: SendOrchestrator;
  let prisma: ReturnType<typeof makePrismaMock>;
  let suppression: ReturnType<typeof makeSuppressionMock>;
  let renderer: ReturnType<typeof makeRendererMock>;
  let logRepo: ReturnType<typeof makeLogRepoMock>;
  let sender: ReturnType<typeof makeSenderMock>;
  let smtpBuilder: { build: jest.Mock };

  beforeEach(async () => {
    prisma = makePrismaMock();
    suppression = makeSuppressionMock();
    renderer = makeRendererMock();
    logRepo = makeLogRepoMock();
    sender = makeSenderMock();
    smtpBuilder = { build: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SendOrchestrator,
        { provide: PrismaService, useValue: prisma },
        { provide: SuppressionService, useValue: suppression },
        { provide: EmailRendererService, useValue: renderer },
        { provide: SmtpTransportBuilder, useValue: smtpBuilder },
        { provide: EmailSendLogRepository, useValue: logRepo },
        { provide: EMAIL_SENDER, useValue: sender },
      ],
    }).compile();

    orchestrator = module.get<SendOrchestrator>(SendOrchestrator);
  });

  // ── Case 1: Suppressed recipient ───────────────────────────────────────────

  describe('suppressed recipient', () => {
    it('skips the draft and never calls EmailSender or EmailSendLogRepository', async () => {
      const draft = makeDraft();
      // logRepo.findByDraftId uses prisma.emailSendLog.findUnique (not draft.findUnique)
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      // Main draft load (prisma.draft.findUnique with include)
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      suppression.isSuppressed.mockResolvedValue(true);

      const result = await orchestrator.sendDraft('draft-uuid-1');

      expect(result).toEqual({ skipped: true, reason: 'suppression' });
      expect(sender.send).not.toHaveBeenCalled();
      expect(logRepo.createWithinTransaction).not.toHaveBeenCalled();
    });
  });

  // ── Case 2: Happy path ─────────────────────────────────────────────────────

  describe('happy path', () => {
    it('opens tx, creates EmailSendLog, updates draft, then calls EmailSender', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null); // idempotency: no existing log
      prisma.draft.findUnique.mockResolvedValueOnce(draft); // main load with relations

      const callOrder: string[] = [];
      logRepo.createWithinTransaction.mockImplementation(() => {
        callOrder.push('createLog');
        return Promise.resolve(makeLogRow());
      });
      prisma._txClient.draft.update.mockImplementation(() => {
        callOrder.push('updateDraft');
        return Promise.resolve({});
      });
      sender.send.mockImplementation(() => {
        callOrder.push('send');
        return Promise.resolve({ messageId: 'msg-abc' });
      });

      const result = await orchestrator.sendDraft('draft-uuid-1');

      expect(result).toEqual({ skipped: false, messageId: 'msg-abc' });
      // Log must be created before draft update, and send must happen after tx.
      expect(callOrder.indexOf('createLog')).toBeLessThan(callOrder.indexOf('updateDraft'));
      expect(callOrder.indexOf('updateDraft')).toBeLessThan(callOrder.indexOf('send'));
      // providerMessageId must be persisted after a successful send.
      expect(logRepo.updateProviderMessageId).toHaveBeenCalledWith('log-uuid-1', 'msg-abc');
    });
  });

  // ── Case 3: Sender failure → compensation ─────────────────────────────────

  describe('sender failure', () => {
    it('runs compensation tx (delete log + revert draft status) and rethrows', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null); // idempotency: no existing log
      prisma.draft.findUnique.mockResolvedValueOnce(draft); // main load with relations
      logRepo.createWithinTransaction.mockResolvedValue(makeLogRow());
      sender.send.mockRejectedValue(new Error('SMTP connection refused'));

      await expect(orchestrator.sendDraft('draft-uuid-1')).rejects.toThrow(
        'SMTP connection refused',
      );

      // Compensation: $transaction called twice (once for commit, once for rollback).
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);

      // Second call is the compensation tx — it should exist.
      expect(prisma.$transaction.mock.calls.length).toBe(2);
    });
  });

  // ── Case 4: Renderer failure ───────────────────────────────────────────────

  describe('renderer failure', () => {
    it('throws before opening any tx; no EmailSendLogRepository calls', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null); // idempotency: no existing log
      prisma.draft.findUnique.mockResolvedValueOnce(draft); // main load with relations
      renderer.render.mockImplementation(() => {
        throw new EmailRendererError('buildUnsubscribeUrl returned empty URL');
      });

      await expect(orchestrator.sendDraft('draft-uuid-1')).rejects.toThrow(EmailRendererError);

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(logRepo.createWithinTransaction).not.toHaveBeenCalled();
      expect(sender.send).not.toHaveBeenCalled();
    });
  });

  // ── Case 5: Idempotency ────────────────────────────────────────────────────

  describe('idempotency', () => {
    it('returns already_sent without calling EmailSender if log exists and draft is terminal', async () => {
      logRepo.findByDraftId.mockResolvedValueOnce(makeLogRow());
      prisma.draft.findUnique.mockResolvedValueOnce({
        status: DraftStatus.auto_sent,
      });

      const result = await orchestrator.sendDraft('draft-uuid-1');

      expect(result).toEqual({ skipped: true, reason: 'already_sent' });
      expect(sender.send).not.toHaveBeenCalled();
      expect(logRepo.createWithinTransaction).not.toHaveBeenCalled();
    });
  });
});
