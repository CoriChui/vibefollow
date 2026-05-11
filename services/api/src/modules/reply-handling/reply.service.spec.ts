/**
 * ReplyService unit tests.
 *
 * All external dependencies (PrismaService, EmailSendLogRepository) are mocked.
 * Tests verify the persistReply() control flow without hitting the database.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ReplyService } from './reply.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { EmailSendLogRepository } from '../email-sending/hallucination-log/email-send-log.repository.js';
import { ReplyCopilotAnalyserService } from './reply-copilot-analyser.service.js';
import { ReplyForwarderService } from './reply-forwarder.service.js';
import type { PostmarkInboundPayload } from './dto/postmark-inbound.dto.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const TRACKED_USER_ID = '00000000-0000-4000-8000-000000000002';
const DRAFT_ID = '00000000-0000-4000-8000-000000000003';
const REPLY_ID = '00000000-0000-4000-8000-000000000004';
const PROVIDER_MSG_ID = 'postmark-msg-abc123';

function makePayload(overrides: Partial<PostmarkInboundPayload> = {}): PostmarkInboundPayload {
  return {
    MessageID: 'reply-msg-xyz',
    From: 'user@example.com',
    FromFull: { Email: 'user@example.com', Name: 'Test User' },
    Subject: 'Re: Welcome to the app',
    TextBody: 'Thanks for the email!',
    HtmlBody: '<p>Thanks for the email!</p>',
    Headers: [
      { Name: 'In-Reply-To', Value: `<${PROVIDER_MSG_ID}>` },
      { Name: 'References', Value: `<${PROVIDER_MSG_ID}>` },
    ],
    ...overrides,
  };
}

function makeSendLog(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'log-id-001',
    projectId: PROJECT_ID,
    draftId: DRAFT_ID,
    trackedUserId: TRACKED_USER_ID,
    toEmail: 'user@example.com',
    status: 'sent',
    prompt: {},
    retrievedChunks: [],
    llmReasoning: 'test',
    confidenceScore: 0.9,
    providerMessageId: PROVIDER_MSG_ID,
    sentAt: new Date(),
    createdAt: new Date(),
    ...overrides,
  };
}

function makeReplyRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: REPLY_ID,
    projectId: PROJECT_ID,
    trackedUserId: TRACKED_USER_ID,
    draftId: DRAFT_ID,
    providerMessageId: 'reply-msg-xyz',
    inReplyTo: `<${PROVIDER_MSG_ID}>`,
    references: `<${PROVIDER_MSG_ID}>`,
    fromEmail: 'user@example.com',
    subject: 'Re: Welcome to the app',
    bodyText: 'Thanks for the email!',
    bodyHtml: '<p>Thanks for the email!</p>',
    headersRaw: {},
    state: 'received',
    tone: null,
    toneReasoning: null,
    analysedAt: null,
    receivedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('ReplyService', () => {
  let service: ReplyService;
  let mockPrisma: { reply: { create: jest.Mock } };
  let mockEmailSendLogRepo: { findByProviderMessageId: jest.Mock };
  let mockReplyCopilotAnalyser: { analyse: jest.Mock };

  beforeEach(async () => {
    mockPrisma = {
      reply: {
        create: jest.fn().mockResolvedValue(makeReplyRow()),
      },
    };

    mockEmailSendLogRepo = {
      findByProviderMessageId: jest.fn().mockResolvedValue(makeSendLog()),
    };

    // ReplyCopilotAnalyserService is fire-and-forget; mock it to resolve immediately.
    mockReplyCopilotAnalyser = {
      analyse: jest.fn().mockResolvedValue(undefined),
    };

    // ReplyForwarderService is fire-and-forget; mock to resolve immediately.
    const mockReplyForwarder = {
      forward: jest.fn().mockResolvedValue({ forwarded: false, reason: 'mocked' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReplyService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: EmailSendLogRepository, useValue: mockEmailSendLogRepo },
        { provide: ReplyCopilotAnalyserService, useValue: mockReplyCopilotAnalyser },
        { provide: ReplyForwarderService, useValue: mockReplyForwarder },
      ],
    }).compile();

    service = module.get<ReplyService>(ReplyService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // ── Happy path ──────────────────────────────────────────────────────────────

  describe('persistReply — happy path', () => {
    it('creates a Reply row and returns skipped=false with replyId + draftId', async () => {
      const payload = makePayload();
      const result = await service.persistReply(payload);

      expect(result).toEqual({ skipped: false, replyId: REPLY_ID, draftId: DRAFT_ID });
      expect(mockPrisma.reply.create).toHaveBeenCalledTimes(1);
      expect(mockPrisma.reply.create).toHaveBeenCalledWith(
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          data: expect.objectContaining({
            projectId: PROJECT_ID,
            trackedUserId: TRACKED_USER_ID,
            draftId: DRAFT_ID,
            state: 'received',
            fromEmail: 'user@example.com',
            bodyText: 'Thanks for the email!',
          }),
        }),
      );
    });

    it('strips angle-brackets from In-Reply-To when looking up providerMessageId', async () => {
      await service.persistReply(makePayload());

      expect(mockEmailSendLogRepo.findByProviderMessageId).toHaveBeenCalledWith(PROVIDER_MSG_ID);
    });

    it('strips the @<host> suffix Postmark appends to outbound Message-Id headers', async () => {
      // Real-world: Postmark's `sendEmail` API returns the bare GUID, which we
      // persist as provider_message_id. But the outbound Message-Id header is
      // `<GUID@mtasv.net>` — so recipient MUAs reply with In-Reply-To carrying
      // that full form. The lookup must compare against the bare GUID.
      const payload = makePayload({
        Headers: [
          { Name: 'In-Reply-To', Value: `<${PROVIDER_MSG_ID}@mtasv.net>` },
          { Name: 'References', Value: `<${PROVIDER_MSG_ID}@mtasv.net>` },
        ],
      });

      const result = await service.persistReply(payload);

      expect(mockEmailSendLogRepo.findByProviderMessageId).toHaveBeenCalledWith(PROVIDER_MSG_ID);
      expect(result).toMatchObject({ skipped: false });
    });

    it('headersRaw contains the original headers array', async () => {
      await service.persistReply(makePayload());

      expect(mockPrisma.reply.create).toHaveBeenCalledWith(
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          data: expect.objectContaining({
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
            headersRaw: expect.arrayContaining([
              expect.objectContaining({ Name: 'In-Reply-To' }),
              expect.objectContaining({ Name: 'References' }),
            ]),
          }),
        }),
      );
    });

    it('falls back to From field when FromFull.Email is absent', async () => {
      const payload = makePayload({
        From: 'fallback@example.com',
        FromFull: { Email: '' },
      });
      await service.persistReply(payload);

      // Empty string is falsy, so falls back to From
      expect(mockPrisma.reply.create).toHaveBeenCalledWith(
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          data: expect.objectContaining({ fromEmail: 'fallback@example.com' }),
        }),
      );
    });
  });

  // ── In-Reply-To miss ────────────────────────────────────────────────────────

  describe('persistReply — In-Reply-To miss', () => {
    it('returns skipped=true/no_project_match when no EmailSendLog matches In-Reply-To', async () => {
      mockEmailSendLogRepo.findByProviderMessageId.mockResolvedValue(null);

      const result = await service.persistReply(makePayload());

      expect(result).toEqual({ skipped: true, reason: 'no_project_match' });
      expect(mockPrisma.reply.create).not.toHaveBeenCalled();
    });

    it('returns skipped=true/no_project_match when payload has no Headers (no In-Reply-To)', async () => {
      const payload = makePayload({ Headers: [] });
      mockEmailSendLogRepo.findByProviderMessageId.mockResolvedValue(null);

      const result = await service.persistReply(payload);

      expect(result).toEqual({ skipped: true, reason: 'no_project_match' });
      expect(mockPrisma.reply.create).not.toHaveBeenCalled();
    });

    it('skips lookup when In-Reply-To header is absent (no raw lookup)', async () => {
      const payload = makePayload({ Headers: [{ Name: 'X-Other', Value: 'foo' }] });
      // findByProviderMessageId should never be called if In-Reply-To is absent
      mockEmailSendLogRepo.findByProviderMessageId.mockResolvedValue(null);

      const result = await service.persistReply(payload);

      expect(result).toEqual({ skipped: true, reason: 'no_project_match' });
      // findByProviderMessageId is NOT called when In-Reply-To is missing
      expect(mockEmailSendLogRepo.findByProviderMessageId).not.toHaveBeenCalled();
    });
  });

  // ── TrackedUser miss ────────────────────────────────────────────────────────

  describe('persistReply — trackedUserId miss', () => {
    it('returns skipped=true/no_tracked_user when EmailSendLog has null trackedUserId', async () => {
      mockEmailSendLogRepo.findByProviderMessageId.mockResolvedValue(
        makeSendLog({ trackedUserId: null }),
      );

      const result = await service.persistReply(makePayload());

      expect(result).toEqual({ skipped: true, reason: 'no_tracked_user' });
      expect(mockPrisma.reply.create).not.toHaveBeenCalled();
    });
  });
});
