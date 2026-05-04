/**
 * ReplyDraftService unit tests.
 *
 * All external dependencies are mocked. Tests assert control-flow and
 * status transitions without touching the database or network.
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ReplyDraftService } from './reply-draft.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { SendOrchestrator } from '../email-sending/send-orchestrator.service.js';
import { AgentActionWriter } from '../chat/agent-action-writer.service.js';
import { ReplyCopilotAnalyserService } from './reply-copilot-analyser.service.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const FOUNDER_ID = 'founder-uuid-1';
const PROJECT_ID = 'project-uuid-1';
const REPLY_ID = 'reply-uuid-1';
const REPLY_DRAFT_ID = 'rdraft-uuid-1';
const AGENT_ACTION_ID = 'agent-action-uuid-1';

function makeReplyDraft(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: REPLY_DRAFT_ID,
    replyId: REPLY_ID,
    projectId: PROJECT_ID,
    bodyText: 'Hi there, thanks for reaching out!',
    bodyHtml: null,
    status: 'pending',
    generatedAt: new Date('2024-06-15T10:00:00Z'),
    approvedAt: null,
    approvedByFounderId: null,
    agentActionId: null,
    providerMessageId: null,
    createdAt: new Date('2024-06-15T10:00:00Z'),
    updatedAt: new Date('2024-06-15T10:00:00Z'),
    ...overrides,
  };
}

function makeProject() {
  return {
    id: PROJECT_ID,
    founderId: FOUNDER_ID,
    name: 'Test Project',
    timezone: 'UTC',
    status: 'active',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

// ---------------------------------------------------------------------------
// Mock factories
// ---------------------------------------------------------------------------

function makePrismaMock() {
  const txClient = {
    replyDraft: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      create: jest.fn().mockResolvedValue({
        id: 'new-rdraft-uuid',
        replyId: REPLY_ID,
        projectId: PROJECT_ID,
        bodyText: 'new body',
        status: 'pending',
      }),
    },
    reply: {
      update: jest.fn().mockResolvedValue({}),
    },
    agentAction: {
      create: jest.fn().mockResolvedValue({ id: AGENT_ACTION_ID }),
    },
  };

  return {
    $transaction: jest
      .fn()
      .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txClient)),
    _tx: txClient,
    replyDraft: {
      update: jest.fn().mockResolvedValue({}),
    },
  };
}

function makeProjectsServiceMock() {
  return {
    getOwned: jest.fn().mockResolvedValue(makeProject()),
  };
}

function makeSendOrchestratorMock() {
  return {
    sendReplyDraft: jest.fn().mockResolvedValue({
      providerMessageId: 'msg-provider-123',
      emailSendLogId: 'log-uuid-1',
    }),
  };
}

function makeAgentActionWriterMock(txClient: unknown) {
  return {
    execute: jest
      .fn()
      .mockImplementation(
        async (opts: {
          beforeStateLoader: (tx: unknown) => Promise<unknown>;
          mutator: (tx: unknown, before: unknown) => Promise<unknown>;
        }) => {
          const before = await opts.beforeStateLoader(txClient);
          const after = await opts.mutator(txClient, before);
          return { before, after, agentActionId: AGENT_ACTION_ID };
        },
      ),
  };
}

function makeAnalyserMock() {
  return {
    draftOnly: jest.fn().mockResolvedValue({
      replyDraftId: 'new-rdraft-uuid-2',
      bodyText: 'regenerated body',
      intent: 'interested',
    }),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ReplyDraftService', () => {
  let service: ReplyDraftService;
  let prisma: ReturnType<typeof makePrismaMock>;
  let projects: ReturnType<typeof makeProjectsServiceMock>;
  let sendOrchestrator: ReturnType<typeof makeSendOrchestratorMock>;
  let agentActionWriter: ReturnType<typeof makeAgentActionWriterMock>;
  let analyser: ReturnType<typeof makeAnalyserMock>;

  beforeEach(async () => {
    prisma = makePrismaMock();
    projects = makeProjectsServiceMock();
    sendOrchestrator = makeSendOrchestratorMock();
    agentActionWriter = makeAgentActionWriterMock(prisma._tx);
    analyser = makeAnalyserMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReplyDraftService,
        { provide: PrismaService, useValue: prisma },
        { provide: ProjectsService, useValue: projects },
        { provide: SendOrchestrator, useValue: sendOrchestrator },
        { provide: AgentActionWriter, useValue: agentActionWriter },
        { provide: ReplyCopilotAnalyserService, useValue: analyser },
      ],
    }).compile();

    service = module.get<ReplyDraftService>(ReplyDraftService);
  });

  // ── approveAndSend ─────────────────────────────────────────────────────────

  describe('approveAndSend', () => {
    it('asserts project ownership before acting', async () => {
      const pendingDraft = makeReplyDraft({ status: 'pending' });
      prisma._tx.replyDraft.findFirst.mockResolvedValueOnce(pendingDraft);

      await service.approveAndSend({
        founderId: FOUNDER_ID,
        projectId: PROJECT_ID,
        replyDraftId: REPLY_DRAFT_ID,
      });

      expect(projects.getOwned).toHaveBeenCalledWith(FOUNDER_ID, PROJECT_ID);
    });

    it('wraps mutation in AgentActionWriter with toolName=af_approve_reply_draft', async () => {
      const pendingDraft = makeReplyDraft({ status: 'pending' });
      prisma._tx.replyDraft.findFirst.mockResolvedValueOnce(pendingDraft);

      await service.approveAndSend({
        founderId: FOUNDER_ID,
        projectId: PROJECT_ID,
        replyDraftId: REPLY_DRAFT_ID,
      });

      expect(agentActionWriter.execute).toHaveBeenCalledWith(
        expect.objectContaining({ toolName: 'af_approve_reply_draft' }),
      );
    });

    it('calls SendOrchestrator.sendReplyDraft with the agentActionId', async () => {
      const pendingDraft = makeReplyDraft({ status: 'pending' });
      prisma._tx.replyDraft.findFirst.mockResolvedValueOnce(pendingDraft);

      await service.approveAndSend({
        founderId: FOUNDER_ID,
        projectId: PROJECT_ID,
        replyDraftId: REPLY_DRAFT_ID,
      });

      expect(sendOrchestrator.sendReplyDraft).toHaveBeenCalledWith(REPLY_DRAFT_ID, {
        agentActionId: AGENT_ACTION_ID,
      });
    });

    it('persists providerMessageId + agentActionId on the ReplyDraft after send', async () => {
      const pendingDraft = makeReplyDraft({ status: 'pending' });
      prisma._tx.replyDraft.findFirst.mockResolvedValueOnce(pendingDraft);

      const result = await service.approveAndSend({
        founderId: FOUNDER_ID,
        projectId: PROJECT_ID,
        replyDraftId: REPLY_DRAFT_ID,
      });

      expect(prisma.replyDraft.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: REPLY_DRAFT_ID },
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          data: expect.objectContaining({
            providerMessageId: 'msg-provider-123',
            agentActionId: AGENT_ACTION_ID,
            status: 'approved',
          }),
        }),
      );

      expect(result.providerMessageId).toBe('msg-provider-123');
      expect(result.emailSendLogId).toBe('log-uuid-1');
      expect(result.agentActionId).toBe(AGENT_ACTION_ID);
    });

    it('throws NotFoundException when ReplyDraft is not found', async () => {
      prisma._tx.replyDraft.findFirst.mockResolvedValueOnce(null);

      await expect(
        service.approveAndSend({
          founderId: FOUNDER_ID,
          projectId: PROJECT_ID,
          replyDraftId: REPLY_DRAFT_ID,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ForbiddenException when ReplyDraft is not pending', async () => {
      prisma._tx.replyDraft.findFirst.mockResolvedValueOnce(makeReplyDraft({ status: 'approved' }));

      await expect(
        service.approveAndSend({
          founderId: FOUNDER_ID,
          projectId: PROJECT_ID,
          replyDraftId: REPLY_DRAFT_ID,
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ── skip ───────────────────────────────────────────────────────────────────

  describe('skip', () => {
    it('sets ReplyDraft.status=skipped and Reply.dismissedDraftAt via AgentAction', async () => {
      const pendingDraft = makeReplyDraft({ status: 'pending' });
      prisma._tx.replyDraft.findFirst.mockResolvedValueOnce(pendingDraft);

      const result = await service.skip({
        founderId: FOUNDER_ID,
        projectId: PROJECT_ID,
        replyDraftId: REPLY_DRAFT_ID,
      });

      expect(agentActionWriter.execute).toHaveBeenCalledWith(
        expect.objectContaining({ toolName: 'af_skip_reply_draft' }),
      );
      expect(prisma._tx.replyDraft.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: REPLY_DRAFT_ID },
          data: { status: 'skipped' },
        }),
      );
      expect(prisma._tx.reply.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: REPLY_ID },
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          data: expect.objectContaining({ dismissedDraftAt: expect.any(Date) }),
        }),
      );
      expect(result.replyDraftId).toBe(REPLY_DRAFT_ID);
    });

    it('does NOT call SendOrchestrator', async () => {
      const pendingDraft = makeReplyDraft({ status: 'pending' });
      prisma._tx.replyDraft.findFirst.mockResolvedValueOnce(pendingDraft);

      await service.skip({
        founderId: FOUNDER_ID,
        projectId: PROJECT_ID,
        replyDraftId: REPLY_DRAFT_ID,
      });

      expect(sendOrchestrator.sendReplyDraft).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when ReplyDraft is not found', async () => {
      prisma._tx.replyDraft.findFirst.mockResolvedValueOnce(null);

      await expect(
        service.skip({
          founderId: FOUNDER_ID,
          projectId: PROJECT_ID,
          replyDraftId: REPLY_DRAFT_ID,
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ── editAndSave ────────────────────────────────────────────────────────────

  describe('editAndSave', () => {
    it('supersedes the old draft and creates a new one with edited bodyText (BR-3)', async () => {
      const pendingDraft = makeReplyDraft({ status: 'pending' });
      prisma._tx.replyDraft.findFirst.mockResolvedValueOnce(pendingDraft);

      const result = await service.editAndSave({
        founderId: FOUNDER_ID,
        projectId: PROJECT_ID,
        replyDraftId: REPLY_DRAFT_ID,
        bodyText: 'edited body text',
      });

      expect(agentActionWriter.execute).toHaveBeenCalledWith(
        expect.objectContaining({ toolName: 'af_edit_reply_draft' }),
      );
      // Old draft superseded
      expect(prisma._tx.replyDraft.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: REPLY_DRAFT_ID },
          data: { status: 'superseded' },
        }),
      );
      // New draft created
      expect(prisma._tx.replyDraft.create).toHaveBeenCalledWith(
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          data: expect.objectContaining({
            replyId: REPLY_ID,
            bodyText: 'edited body text',
            status: 'pending',
          }),
        }),
      );
      expect(result.newReplyDraftId).toBeDefined();
    });

    it('throws NotFoundException when ReplyDraft is not found', async () => {
      prisma._tx.replyDraft.findFirst.mockResolvedValueOnce(null);

      await expect(
        service.editAndSave({
          founderId: FOUNDER_ID,
          projectId: PROJECT_ID,
          replyDraftId: REPLY_DRAFT_ID,
          bodyText: 'new text',
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ── regenerate ─────────────────────────────────────────────────────────────

  describe('regenerate', () => {
    it('supersedes existing pending drafts then calls analyser.draftOnly', async () => {
      const existing = [makeReplyDraft({ id: 'old-draft-1', status: 'pending' })];
      prisma._tx.replyDraft.findMany.mockResolvedValueOnce(existing);

      const result = await service.regenerate({
        founderId: FOUNDER_ID,
        projectId: PROJECT_ID,
        replyId: REPLY_ID,
      });

      expect(agentActionWriter.execute).toHaveBeenCalledWith(
        expect.objectContaining({ toolName: 'af_compose_reply_draft' }),
      );
      expect(prisma._tx.replyDraft.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: { in: ['old-draft-1'] } },
          data: { status: 'superseded' },
        }),
      );
      expect(analyser.draftOnly).toHaveBeenCalledWith(REPLY_ID);
      expect(result.replyDraftId).toBe('new-rdraft-uuid-2');
      expect(result.bodyText).toBe('regenerated body');
      expect(result.intent).toBe('interested');
    });

    it('still calls analyser.draftOnly even when no existing drafts', async () => {
      prisma._tx.replyDraft.findMany.mockResolvedValueOnce([]);

      await service.regenerate({
        founderId: FOUNDER_ID,
        projectId: PROJECT_ID,
        replyId: REPLY_ID,
      });

      expect(prisma._tx.replyDraft.updateMany).not.toHaveBeenCalled();
      expect(analyser.draftOnly).toHaveBeenCalledWith(REPLY_ID);
    });
  });
});
