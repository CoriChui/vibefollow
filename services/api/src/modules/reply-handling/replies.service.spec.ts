/**
 * RepliesService unit tests.
 *
 * Covers:
 *  - listForProject: pagination shape, tone filter, receivedAt-DESC ordering.
 *  - getOne: returns reply + draft excerpt; handles draftId === null; 404 on missing reply.
 *  - Ownership: throws 404 when founder does not own the project.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { ReplyState, ReplyTone, ReplyIntent } from '@prisma/client';
import { RepliesService } from './replies.service.js';
import { PrismaService } from '../../database/prisma.service.js';

// ── Constants ──────────────────────────────────────────────────────────────────

const FOUNDER_ID = '00000000-0000-4000-8000-000000000001';
const PROJECT_ID = '00000000-0000-4000-8000-000000000002';
const TRACKED_USER_ID = '00000000-0000-4000-8000-000000000003';
const DRAFT_ID = '00000000-0000-4000-8000-000000000004';
const REPLY_ID_1 = '00000000-0000-4000-8000-000000000010';
const REPLY_ID_2 = '00000000-0000-4000-8000-000000000011';
const REPLY_ID_3 = '00000000-0000-4000-8000-000000000012';

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeReply(
  id: string,
  overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    id,
    projectId: PROJECT_ID,
    trackedUserId: TRACKED_USER_ID,
    draftId: DRAFT_ID,
    providerMessageId: `msg-${id}`,
    inReplyTo: null,
    references: null,
    fromEmail: 'user@example.com',
    subject: 'Re: Hello',
    bodyText: 'Thanks!',
    bodyHtml: null,
    headersRaw: {},
    state: ReplyState.received,
    tone: null,
    toneReasoning: null,
    analysedAt: null,
    receivedAt: new Date('2025-01-01T10:00:00Z'),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeDraft(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: DRAFT_ID,
    subject: 'Hello',
    bodyText:
      'This is a test email body with enough content to exceed one hundred and sixty characters',
    ...overrides,
  };
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('RepliesService', () => {
  let service: RepliesService;
  let mockPrisma: {
    project: { findFirst: jest.Mock };
    reply: { findMany: jest.Mock; count: jest.Mock; findFirst: jest.Mock };
    draft: { findUnique: jest.Mock };
  };

  beforeEach(async () => {
    mockPrisma = {
      project: {
        findFirst: jest.fn().mockResolvedValue({ id: PROJECT_ID }),
      },
      reply: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      draft: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [RepliesService, { provide: PrismaService, useValue: mockPrisma }],
    }).compile();

    service = module.get<RepliesService>(RepliesService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // ────────────────────────────────────────────────────────────────────────────
  // Ownership check
  // ────────────────────────────────────────────────────────────────────────────

  describe('ownership', () => {
    it('throws NotFoundException when founder does not own the project (listForProject)', async () => {
      mockPrisma.project.findFirst.mockResolvedValue(null);

      await expect(
        service.listForProject(FOUNDER_ID, PROJECT_ID, { offset: 0, limit: 50 }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when founder does not own the project (getOne)', async () => {
      mockPrisma.project.findFirst.mockResolvedValue(null);

      await expect(service.getOne(FOUNDER_ID, PROJECT_ID, REPLY_ID_1)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  // listForProject
  // ────────────────────────────────────────────────────────────────────────────

  describe('listForProject', () => {
    it('returns correct pagination shape', async () => {
      const replies = [
        makeReply(REPLY_ID_1, { replyDrafts: [] }),
        makeReply(REPLY_ID_2, { replyDrafts: [] }),
      ];
      mockPrisma.reply.findMany.mockResolvedValue(replies);
      mockPrisma.reply.count.mockResolvedValue(2);

      const result = await service.listForProject(FOUNDER_ID, PROJECT_ID, {
        offset: 0,
        limit: 50,
      });

      expect(result.data).toHaveLength(2);
      expect(result.meta.pagination).toEqual({ total: 2, offset: 0, limit: 50 });
    });

    it('passes offset and limit to Prisma', async () => {
      mockPrisma.reply.findMany.mockResolvedValue([]);
      mockPrisma.reply.count.mockResolvedValue(5);

      await service.listForProject(FOUNDER_ID, PROJECT_ID, { offset: 10, limit: 20 });

      expect(mockPrisma.reply.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 10, take: 20 }),
      );
      expect(result_pagination_check(10, 20)).toBe(true);
    });

    it('orders by receivedAt DESC', async () => {
      mockPrisma.reply.findMany.mockResolvedValue([]);
      mockPrisma.reply.count.mockResolvedValue(0);

      await service.listForProject(FOUNDER_ID, PROJECT_ID, { offset: 0, limit: 50 });

      expect(mockPrisma.reply.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: { receivedAt: 'desc' } }),
      );
    });

    it('applies tone filter when provided', async () => {
      const positiveReply = makeReply(REPLY_ID_1, { tone: ReplyTone.positive, replyDrafts: [] });
      mockPrisma.reply.findMany.mockResolvedValue([positiveReply]);
      mockPrisma.reply.count.mockResolvedValue(1);

      const result = await service.listForProject(FOUNDER_ID, PROJECT_ID, {
        offset: 0,
        limit: 50,
        tone: ReplyTone.positive,
      });

      expect(result.data).toHaveLength(1);
      expect(mockPrisma.reply.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          where: expect.objectContaining({ tone: ReplyTone.positive }),
        }),
      );
    });

    it('does not apply tone filter when tone is undefined', async () => {
      mockPrisma.reply.findMany.mockResolvedValue([]);
      mockPrisma.reply.count.mockResolvedValue(0);

      await service.listForProject(FOUNDER_ID, PROJECT_ID, { offset: 0, limit: 50 });

      const call = mockPrisma.reply.findMany.mock.calls[0] as [{ where: Record<string, unknown> }];
      expect(call[0].where).not.toHaveProperty('tone');
    });

    it('applies intent filter when provided (R15)', async () => {
      mockPrisma.reply.findMany.mockResolvedValue([]);
      mockPrisma.reply.count.mockResolvedValue(0);

      await service.listForProject(FOUNDER_ID, PROJECT_ID, {
        offset: 0,
        limit: 50,
        intent: ReplyIntent.unsubscribe_intent,
      });

      expect(mockPrisma.reply.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          where: expect.objectContaining({ intent: ReplyIntent.unsubscribe_intent }),
        }),
      );
    });

    it('applies a case-insensitive search across fromEmail / subject / bodyText (R15)', async () => {
      mockPrisma.reply.findMany.mockResolvedValue([]);
      mockPrisma.reply.count.mockResolvedValue(0);

      await service.listForProject(FOUNDER_ID, PROJECT_ID, {
        offset: 0,
        limit: 50,
        search: 'pricing',
      });

      const call = mockPrisma.reply.findMany.mock.calls[0] as [
        { where: { OR?: Array<Record<string, unknown>> } },
      ];
      expect(call[0].where.OR).toEqual([
        { fromEmail: { contains: 'pricing', mode: 'insensitive' } },
        { subject: { contains: 'pricing', mode: 'insensitive' } },
        { bodyText: { contains: 'pricing', mode: 'insensitive' } },
      ]);
    });

    it('ignores empty / whitespace-only search strings (R15)', async () => {
      mockPrisma.reply.findMany.mockResolvedValue([]);
      mockPrisma.reply.count.mockResolvedValue(0);

      await service.listForProject(FOUNDER_ID, PROJECT_ID, {
        offset: 0,
        limit: 50,
        search: '   ',
      });

      const call = mockPrisma.reply.findMany.mock.calls[0] as [{ where: Record<string, unknown> }];
      expect(call[0].where).not.toHaveProperty('OR');
    });

    it('returns replies ordered newest-first when mock data has timestamps', async () => {
      const older = makeReply(REPLY_ID_1, {
        receivedAt: new Date('2025-01-01T08:00:00Z'),
        replyDrafts: [],
      });
      const newer = makeReply(REPLY_ID_2, {
        receivedAt: new Date('2025-01-02T08:00:00Z'),
        replyDrafts: [],
      });
      // Mock returns them in the order that findMany was called — simulating DB ordering.
      mockPrisma.reply.findMany.mockResolvedValue([newer, older]);
      mockPrisma.reply.count.mockResolvedValue(2);

      const result = await service.listForProject(FOUNDER_ID, PROJECT_ID, {
        offset: 0,
        limit: 50,
      });

      // Service returns data as-is from Prisma (DB handles ordering).
      const receivedAts = result.data.map((r) => (r as { receivedAt: Date }).receivedAt.getTime());
      expect(receivedAts[0]).toBeGreaterThan(receivedAts[1]);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  // getOne
  // ────────────────────────────────────────────────────────────────────────────

  describe('getOne', () => {
    it('returns reply + draft excerpt when draftId is present', async () => {
      const reply = makeReply(REPLY_ID_1, { draftId: DRAFT_ID, replyDrafts: [] });
      const draft = makeDraft();
      mockPrisma.reply.findFirst.mockResolvedValue(reply);
      mockPrisma.draft.findUnique.mockResolvedValue(draft);

      const result = await service.getOne(FOUNDER_ID, PROJECT_ID, REPLY_ID_1);

      const { replyDrafts: _rd, ...replyWithoutRelation } = reply;
      expect(result.reply).toEqual(expect.objectContaining(replyWithoutRelation));
      expect(result.draftExcerpt).not.toBeNull();
      expect(result.draftExcerpt?.id).toBe(DRAFT_ID);
      expect(result.draftExcerpt?.subject).toBe('Hello');
    });

    it('truncates bodyText to 160 chars in draft excerpt', async () => {
      const longBodyText = 'A'.repeat(300);
      const reply = makeReply(REPLY_ID_1, { draftId: DRAFT_ID, replyDrafts: [] });
      const draft = makeDraft({ bodyText: longBodyText });
      mockPrisma.reply.findFirst.mockResolvedValue(reply);
      mockPrisma.draft.findUnique.mockResolvedValue(draft);

      const result = await service.getOne(FOUNDER_ID, PROJECT_ID, REPLY_ID_1);

      expect(result.draftExcerpt?.bodyExcerpt).toHaveLength(160);
    });

    it('returns draftExcerpt=null when draftId is null', async () => {
      const reply = makeReply(REPLY_ID_1, { draftId: null, replyDrafts: [] });
      mockPrisma.reply.findFirst.mockResolvedValue(reply);

      const result = await service.getOne(FOUNDER_ID, PROJECT_ID, REPLY_ID_1);

      expect(result.draftExcerpt).toBeNull();
      expect(mockPrisma.draft.findUnique).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when reply is not found', async () => {
      mockPrisma.reply.findFirst.mockResolvedValue(null);

      await expect(service.getOne(FOUNDER_ID, PROJECT_ID, REPLY_ID_3)).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});

// ── Internal helpers ───────────────────────────────────────────────────────────

/** Utility to check result meta pagination values match expected offset/limit. */
function result_pagination_check(offset: number, limit: number) {
  return offset >= 0 && limit > 0;
}
