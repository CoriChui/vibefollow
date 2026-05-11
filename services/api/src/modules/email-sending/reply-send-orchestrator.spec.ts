/**
 * SendOrchestrator.sendReplyDraft unit tests.
 *
 * Focuses on the REQ-072 guard and the reply-send path.
 * The existing send-orchestrator.spec.ts covers the sendDraft path and is unchanged.
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { SendOrchestrator } from './send-orchestrator.service.js';
import { ReplyDraftSendForbiddenError } from './reply-draft-send-forbidden.error.js';
import { PrismaService } from '../../database/prisma.service.js';
import { SuppressionService } from './suppression/suppression.service.js';
import { EmailRendererService } from './email-renderer.service.js';
import { EMAIL_SENDER } from './email-sender.port.js';
import { EmailSendLogRepository } from './hallucination-log/email-send-log.repository.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';
import { ConfigService } from '@nestjs/config';
import { TemplateRendererService } from '../templates/template-renderer.service.js';
import { UnsubscribeTokenService } from './unsubscribe/unsubscribe-token.service.js';
import {
  PostmarkClientError,
  PostmarkNetworkError,
} from '../email-domains/clients/postmark-error.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const REPLY_DRAFT_ID = 'rdraft-uuid-1';
const AGENT_ACTION_ID = 'aa-uuid-1';
const PROJECT_ID = 'project-uuid-1';
const TRACKED_USER_ID = 'tu-uuid-1';
const REPLY_ID = 'reply-uuid-1';

function makeReplyDraftRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: REPLY_DRAFT_ID,
    replyId: REPLY_ID,
    projectId: PROJECT_ID,
    bodyText: 'Hi there!',
    bodyHtml: null,
    status: 'pending',
    generatedAt: new Date(),
    approvedAt: null,
    approvedByFounderId: null,
    agentActionId: null,
    providerMessageId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    reply: {
      id: REPLY_ID,
      projectId: PROJECT_ID,
      trackedUserId: TRACKED_USER_ID,
      fromEmail: 'user@example.com',
      subject: 'Hello from user',
      providerMessageId: 'original-msg-id',
      references: null,
    },
    project: {
      id: PROJECT_ID,
      founderId: 'founder-uuid-1',
      name: 'Test Project',
      timezone: 'UTC',
      status: 'active',
      setting: null,
    },
    ...overrides,
  };
}

function makeAgentAction() {
  return {
    id: AGENT_ACTION_ID,
    toolName: 'af_approve_reply_draft',
    status: 'executed',
    afterState: { replyDraftId: REPLY_DRAFT_ID },
  };
}

function makeVerifiedDomain() {
  return {
    id: 'domain-uuid-1',
    projectId: PROJECT_ID,
    name: 'acme.io',
    dkimVerified: true,
    dkimVerifiedAt: new Date(),
  };
}

function makeLogRow() {
  return {
    id: 'log-uuid-1',
    replyDraftId: REPLY_DRAFT_ID,
    projectId: PROJECT_ID,
    trackedUserId: TRACKED_USER_ID,
    toEmail: 'user@example.com',
    status: 'sent',
    sentAt: new Date(),
    createdAt: new Date(),
  };
}

// ---------------------------------------------------------------------------
// Mock factories
// ---------------------------------------------------------------------------

function makePrismaMock() {
  const txClient = {
    emailSendLog: {
      delete: jest.fn().mockResolvedValue({}),
    },
    replyDraft: {
      update: jest.fn().mockResolvedValue({}),
    },
  };

  return {
    agentAction: {
      findFirst: jest.fn(),
    },
    replyDraft: {
      findUnique: jest.fn(),
    },
    trackedUser: {
      findUnique: jest.fn().mockResolvedValue({ id: TRACKED_USER_ID }),
    },
    project: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Test Project' }),
    },
    setting: {
      findUnique: jest.fn().mockResolvedValue({ fromLocalPart: 'hello' }),
    },
    $transaction: jest
      .fn()
      .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txClient)),
    _txClient: txClient,
  };
}

function makeLogRepoMock() {
  return {
    createWithinTransaction: jest.fn().mockResolvedValue(makeLogRow()),
    deleteById: jest.fn().mockResolvedValue(undefined),
    findByDraftId: jest.fn().mockResolvedValue(null),
    findByReplyDraftId: jest.fn().mockResolvedValue(null),
    updateProviderMessageId: jest.fn().mockResolvedValue(undefined),
  };
}

function makeSenderMock() {
  return { send: jest.fn().mockResolvedValue({ messageId: 'sent-msg-id-456' }) };
}

function makeEmailDomainServiceMock() {
  return {
    getDomainForProject: jest.fn().mockResolvedValue(makeVerifiedDomain()),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SendOrchestrator.sendReplyDraft', () => {
  let orchestrator: SendOrchestrator;
  let prisma: ReturnType<typeof makePrismaMock>;
  let logRepo: ReturnType<typeof makeLogRepoMock>;
  let sender: ReturnType<typeof makeSenderMock>;
  let emailDomainService: ReturnType<typeof makeEmailDomainServiceMock>;

  beforeEach(async () => {
    prisma = makePrismaMock();
    logRepo = makeLogRepoMock();
    sender = makeSenderMock();
    emailDomainService = makeEmailDomainServiceMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SendOrchestrator,
        { provide: PrismaService, useValue: prisma },
        {
          provide: SuppressionService,
          useValue: { isSuppressed: jest.fn().mockResolvedValue(false) },
        },
        { provide: EmailRendererService, useValue: { render: jest.fn() } },
        { provide: EmailSendLogRepository, useValue: logRepo },
        { provide: EmailDomainService, useValue: emailDomainService },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('send.aifollowups.com') },
        },
        { provide: EMAIL_SENDER, useValue: sender },
        {
          provide: TemplateRendererService,
          useValue: { compileDraft: jest.fn().mockResolvedValue(null) },
        },
        {
          provide: UnsubscribeTokenService,
          useValue: {
            buildUnsubscribeUrl: jest.fn().mockReturnValue('https://example.com/unsub/abc'),
          },
        },
      ],
    }).compile();

    orchestrator = module.get<SendOrchestrator>(SendOrchestrator);
  });

  // ── REQ-072 guard ──────────────────────────────────────────────────────────

  describe('REQ-072 guard (BR-1)', () => {
    it('REJECTS with ReplyDraftSendForbiddenError when no matching AgentAction exists', async () => {
      prisma.agentAction.findFirst.mockResolvedValueOnce(null);

      await expect(
        orchestrator.sendReplyDraft(REPLY_DRAFT_ID, { agentActionId: AGENT_ACTION_ID }),
      ).rejects.toThrow(ReplyDraftSendForbiddenError);

      // Email must NOT have been sent
      expect(sender.send).not.toHaveBeenCalled();
    });

    it('REJECTS when AgentAction exists but toolName is wrong', async () => {
      // Simulate: findFirst returns null because toolName filter doesn't match
      prisma.agentAction.findFirst.mockResolvedValueOnce(null);

      await expect(
        orchestrator.sendReplyDraft(REPLY_DRAFT_ID, { agentActionId: AGENT_ACTION_ID }),
      ).rejects.toThrow(ReplyDraftSendForbiddenError);
    });

    it('REJECTS when AgentAction exists but status is not executed', async () => {
      // findFirst with the WHERE clause returns null → rejected
      prisma.agentAction.findFirst.mockResolvedValueOnce(null);

      await expect(
        orchestrator.sendReplyDraft(REPLY_DRAFT_ID, { agentActionId: AGENT_ACTION_ID }),
      ).rejects.toThrow(ReplyDraftSendForbiddenError);
    });

    it('ACCEPTS when a matching AgentAction (status=executed, correct toolName) exists', async () => {
      prisma.agentAction.findFirst.mockResolvedValueOnce(makeAgentAction());
      prisma.replyDraft.findUnique.mockResolvedValueOnce(makeReplyDraftRow());

      const result = await orchestrator.sendReplyDraft(REPLY_DRAFT_ID, {
        agentActionId: AGENT_ACTION_ID,
      });

      expect(result.providerMessageId).toBe('sent-msg-id-456');
      expect(sender.send).toHaveBeenCalledTimes(1);
    });
  });

  // ── Happy path ─────────────────────────────────────────────────────────────

  describe('happy path', () => {
    it('creates EmailSendLog with replyDraftId (not draftId) inside transaction', async () => {
      prisma.agentAction.findFirst.mockResolvedValueOnce(makeAgentAction());
      prisma.replyDraft.findUnique.mockResolvedValueOnce(makeReplyDraftRow());

      await orchestrator.sendReplyDraft(REPLY_DRAFT_ID, { agentActionId: AGENT_ACTION_ID });

      expect(logRepo.createWithinTransaction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          draftId: null,
          replyDraftId: REPLY_DRAFT_ID,
        }),
      );
    });

    it('sets In-Reply-To and References headers from parent Reply.providerMessageId', async () => {
      prisma.agentAction.findFirst.mockResolvedValueOnce(makeAgentAction());
      prisma.replyDraft.findUnique.mockResolvedValueOnce(makeReplyDraftRow());

      await orchestrator.sendReplyDraft(REPLY_DRAFT_ID, { agentActionId: AGENT_ACTION_ID });

      const sentMessage = (sender.send.mock.calls[0] as unknown[])[0] as {
        headers: Record<string, string>;
        subject: string;
      };
      expect(sentMessage.headers['In-Reply-To']).toBe('<original-msg-id>');
      expect(sentMessage.headers['References']).toContain('original-msg-id');
    });

    it('prefixes subject with "Re: " idempotently', async () => {
      prisma.agentAction.findFirst.mockResolvedValueOnce(makeAgentAction());
      prisma.replyDraft.findUnique.mockResolvedValueOnce(makeReplyDraftRow());

      await orchestrator.sendReplyDraft(REPLY_DRAFT_ID, { agentActionId: AGENT_ACTION_ID });

      const sentMessage = (sender.send.mock.calls[0] as unknown[])[0] as { subject: string };
      expect(sentMessage.subject).toBe('Re: Hello from user');
    });

    it('does NOT double-prefix "Re: " if subject already starts with it', async () => {
      prisma.agentAction.findFirst.mockResolvedValueOnce(makeAgentAction());
      prisma.replyDraft.findUnique.mockResolvedValueOnce(
        makeReplyDraftRow({
          reply: {
            id: REPLY_ID,
            projectId: PROJECT_ID,
            trackedUserId: TRACKED_USER_ID,
            fromEmail: 'user@example.com',
            subject: 'Re: Hello from user',
            providerMessageId: 'original-msg-id',
            references: null,
          },
        }),
      );

      await orchestrator.sendReplyDraft(REPLY_DRAFT_ID, { agentActionId: AGENT_ACTION_ID });

      const sentMessage = (sender.send.mock.calls[0] as unknown[])[0] as { subject: string };
      expect(sentMessage.subject).toBe('Re: Hello from user');
    });

    it('persists providerMessageId after successful send', async () => {
      prisma.agentAction.findFirst.mockResolvedValueOnce(makeAgentAction());
      prisma.replyDraft.findUnique.mockResolvedValueOnce(makeReplyDraftRow());

      await orchestrator.sendReplyDraft(REPLY_DRAFT_ID, { agentActionId: AGENT_ACTION_ID });

      expect(logRepo.updateProviderMessageId).toHaveBeenCalledWith('log-uuid-1', 'sent-msg-id-456');
    });
  });

  // ── Sender failure → compensation ─────────────────────────────────────────

  describe('sender failure', () => {
    it('runs compensation tx on a definite Postmark rejection (4xx)', async () => {
      prisma.agentAction.findFirst.mockResolvedValueOnce(makeAgentAction());
      prisma.replyDraft.findUnique.mockResolvedValueOnce(makeReplyDraftRow());
      sender.send.mockRejectedValueOnce(
        new PostmarkClientError('Validation error: from address invalid', 422, 300),
      );

      await expect(
        orchestrator.sendReplyDraft(REPLY_DRAFT_ID, { agentActionId: AGENT_ACTION_ID }),
      ).rejects.toThrow('Validation error');

      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    });

    it('does NOT compensate on an ambiguous network failure (no rollback — duplicate-prevention)', async () => {
      prisma.agentAction.findFirst.mockResolvedValueOnce(makeAgentAction());
      prisma.replyDraft.findUnique.mockResolvedValueOnce(makeReplyDraftRow());
      sender.send.mockRejectedValueOnce(
        new PostmarkNetworkError('socket hang up', new Error('ECONNRESET')),
      );

      await expect(
        orchestrator.sendReplyDraft(REPLY_DRAFT_ID, { agentActionId: AGENT_ACTION_ID }),
      ).rejects.toThrow('socket hang up');

      // Only the commit tx ran; no rollback.
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });
});
