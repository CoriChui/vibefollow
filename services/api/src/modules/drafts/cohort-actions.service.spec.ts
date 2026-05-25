/**
 * CohortActionsService unit tests.
 *
 * The five bulk operations each get their own block: approveCohort,
 * skipCohort, postponeCohort, editCohort, stats. Ownership is exercised
 * once (via approveCohort) since loadOwnedCohort is private + shared.
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, BadRequestException } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { DraftStatus } from '@prisma/client';
import { CohortActionsService } from './cohort-actions.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { QueueName } from '../../queues/queue-names.js';

function makePrismaMock() {
  return {
    cohortDraft: {
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    draft: {
      updateMany: jest.fn(),
      count: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    project: {
      findUniqueOrThrow: jest.fn(),
    },
    reply: {
      count: jest.fn(),
    },
    $transaction: jest.fn(),
  };
}

function makeCohort(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: 'cohort-1',
    projectId: 'project-1',
    triggerRule: 'welcome',
    signature: 'sig-1',
    schemaVersion: 'v2',
    subjectTemplate: '{{first_name}}, your assistant is ready',
    bodyHtmlTemplate: '<p>{{opener}}<br>Body</p>',
    bodyTextTemplate: '{{opener}}\n\nBody',
    ctaText: 'Click',
    ctaUrl: 'https://example.com',
    reasoning: 'because',
    confidence: 0.9,
    prompt: {},
    retrievedChunks: [],
    llmInputTokens: 0,
    llmCachedInputTokens: 0,
    llmCacheCreationTokens: 0,
    llmOutputTokens: 0,
    llmCostMicroUsd: 0,
    llmModel: 'claude-sonnet',
    generatedAt: new Date('2024-06-15T10:00:00Z'),
    expiresAt: new Date('2024-06-22T10:00:00Z'),
    ...overrides,
  };
}

function makeDraft(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: 'draft-1',
    projectId: 'project-1',
    cohortDraftId: 'cohort-1',
    trackedUserId: 'user-1',
    triggerRule: 'welcome',
    status: DraftStatus.pending,
    subject: 'Tessa, your assistant is ready',
    bodyHtml: '<p>Hi</p>',
    bodyText: 'Welcome opener line.\n\nShared body.',
    ctaText: 'Click',
    ctaUrl: 'https://example.com',
    reasoning: null,
    confidence: null,
    escalateToHuman: false,
    escalationReason: null,
    escalationNotes: null,
    deadlineAt: new Date('2024-06-15T14:00:00Z'),
    sentAt: null,
    editedAt: null,
    postponedAt: null,
    skippedAt: null,
    createdAt: new Date('2024-06-15T10:00:00Z'),
    updatedAt: new Date('2024-06-15T10:00:00Z'),
    trackedUser: {
      id: 'user-1',
      projectId: 'project-1',
      externalUserId: 'ext-1',
      email: 'tessa@example.com',
      timezone: null,
      traits: { first_name: 'Tessa' },
      lifecycleStage: 'signed_up',
      engagementScore: 0,
      manuallyDisabled: false,
      planName: null,
      planInterval: null,
      planMrr: null,
      createdAt: new Date('2024-06-10T00:00:00Z'),
      updatedAt: new Date('2024-06-15T10:00:00Z'),
      lastEventAt: null,
    },
    ...overrides,
  };
}

describe('CohortActionsService', () => {
  let service: CohortActionsService;
  let prisma: ReturnType<typeof makePrismaMock>;
  let queueAdd: jest.Mock;

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma = makePrismaMock();
    // Default: $transaction passes through its array of promises.
    prisma.$transaction.mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
    queueAdd = jest.fn().mockResolvedValue({ id: 'mock-job-1' });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CohortActionsService,
        { provide: PrismaService, useValue: prisma },
        // BullMQ queue mock — sendCohortNow enqueues an off-schedule
        // deadline-cron job. The other methods don't touch the queue.
        { provide: getQueueToken(QueueName.DraftsDeadline), useValue: { add: queueAdd } },
      ],
    }).compile();
    service = module.get(CohortActionsService);
  });

  // ── Ownership ──────────────────────────────────────────────────────────────
  describe('ownership', () => {
    it('throws NotFoundException when the founder does not own the cohort project', async () => {
      prisma.cohortDraft.findFirst.mockResolvedValueOnce(null);
      await expect(service.approveCohort('other-founder', 'cohort-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('queries by both cohort id AND project.founderId join (no tenant leak)', async () => {
      prisma.cohortDraft.findFirst.mockResolvedValueOnce(makeCohort());
      prisma.draft.updateMany.mockResolvedValueOnce({ count: 0 });
      prisma.draft.count.mockResolvedValueOnce(0);

      await service.approveCohort('founder-1', 'cohort-1');

      expect(prisma.cohortDraft.findFirst).toHaveBeenCalledWith({
        where: { id: 'cohort-1', project: { founderId: 'founder-1' } },
      });
    });
  });

  // ── approveCohort ──────────────────────────────────────────────────────────
  describe('approveCohort', () => {
    it('flips mutable children to approved and counts terminal children as skipped', async () => {
      prisma.cohortDraft.findFirst.mockResolvedValueOnce(makeCohort());
      prisma.draft.updateMany.mockResolvedValueOnce({ count: 3 });
      prisma.draft.count.mockResolvedValueOnce(5); // 3 affected + 2 terminal

      const result = await service.approveCohort('founder-1', 'cohort-1');

      expect(prisma.draft.updateMany).toHaveBeenCalledWith({
        where: { cohortDraftId: 'cohort-1', status: { in: ['pending', 'edited', 'postponed'] } },
        data: { status: 'approved' },
      });
      expect(result).toEqual({ cohortDraftId: 'cohort-1', affected: 3, skipped: 2 });
    });
  });

  // ── skipCohort ─────────────────────────────────────────────────────────────
  describe('skipCohort', () => {
    it('flips every mutable child draft to skipped and sets skippedAt', async () => {
      prisma.cohortDraft.findFirst.mockResolvedValueOnce(makeCohort());
      prisma.draft.updateMany.mockResolvedValueOnce({ count: 4 });
      prisma.draft.count.mockResolvedValueOnce(4);

      const result = await service.skipCohort('founder-1', 'cohort-1');

      expect(prisma.draft.updateMany).toHaveBeenCalledWith({
        where: {
          cohortDraftId: 'cohort-1',
          status: { in: ['pending', 'approved', 'edited', 'postponed'] },
        },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: { status: 'skipped', skippedAt: expect.any(Date) },
      });
      expect(result).toEqual({ cohortDraftId: 'cohort-1', affected: 4, skipped: 0 });
    });
  });

  // ── postponeCohort ─────────────────────────────────────────────────────────
  describe('postponeCohort', () => {
    it('bumps deadlineAt by `hours` and flips status to postponed for each mutable draft', async () => {
      prisma.cohortDraft.findFirst.mockResolvedValueOnce(makeCohort());
      // Two drafts: one with future deadline, one already in the past.
      const futureDeadline = new Date(Date.now() + 60 * 60 * 1000);
      const pastDeadline = new Date(Date.now() - 60 * 60 * 1000);
      prisma.draft.findMany.mockResolvedValueOnce([
        { id: 'd1', deadlineAt: futureDeadline },
        { id: 'd2', deadlineAt: pastDeadline },
      ]);
      prisma.draft.update.mockResolvedValue({});
      prisma.draft.count.mockResolvedValueOnce(2);

      const result = await service.postponeCohort('founder-1', 'cohort-1', 2);

      expect(prisma.draft.update).toHaveBeenCalledTimes(2);
      const calls = prisma.draft.update.mock.calls as Array<
        [{ where: { id: string }; data: { deadlineAt: Date; status: string; postponedAt: Date } }]
      >;
      // Future-deadline draft: bumped by 2h from its original future time.
      expect(calls[0][0].data.deadlineAt.getTime()).toBeGreaterThan(futureDeadline.getTime());
      // Past-deadline draft: bumped from `now`, not from the stale past time.
      expect(calls[1][0].data.deadlineAt.getTime()).toBeGreaterThan(Date.now() + 60 * 60 * 1000);
      // All children flipped to postponed.
      for (const [args] of calls) {
        expect(args.data.status).toBe('postponed');
        expect(args.data.postponedAt).toBeInstanceOf(Date);
      }
      expect(result).toEqual({ cohortDraftId: 'cohort-1', affected: 2, skipped: 0 });
    });
  });

  // ── editCohort ─────────────────────────────────────────────────────────────
  describe('editCohort', () => {
    it('rejects with BadRequestException when no template fields are supplied', async () => {
      prisma.cohortDraft.findFirst.mockResolvedValueOnce(makeCohort());
      await expect(service.editCohort('founder-1', 'cohort-1', {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.cohortDraft.update).not.toHaveBeenCalled();
    });

    it('persists the new templates and re-renders every mutable child draft', async () => {
      prisma.cohortDraft.findFirst.mockResolvedValueOnce(makeCohort());
      prisma.cohortDraft.update.mockResolvedValueOnce(makeCohort());
      prisma.project.findUniqueOrThrow.mockResolvedValueOnce({
        id: 'project-1',
        name: 'Test Project',
        timezone: 'UTC',
        founder: { name: 'Konstantin Tsoy' },
      });
      prisma.draft.findMany.mockResolvedValueOnce([makeDraft()]);
      prisma.draft.update.mockResolvedValue({});
      prisma.draft.count.mockResolvedValueOnce(1);

      const result = await service.editCohort('founder-1', 'cohort-1', {
        subjectTemplate: 'Hi {{first_name}} — updated',
        bodyTextTemplate: '{{opener}}\n\nUpdated shared body.',
      });

      // Cohort row was updated with new templates.
      expect(prisma.cohortDraft.update).toHaveBeenCalledWith({
        where: { id: 'cohort-1' },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          subjectTemplate: 'Hi {{first_name}} — updated',
          bodyTextTemplate: '{{opener}}\n\nUpdated shared body.',
        }),
      });
      // Child draft was re-rendered: status flipped to `edited`, subject
      // substituted with the recipient's first_name.
      expect(prisma.draft.update).toHaveBeenCalledTimes(1);
      const [updateCall] = prisma.draft.update.mock.calls as Array<
        [{ where: { id: string }; data: { subject: string; status: string; editedAt: Date } }]
      >;
      expect(updateCall[0].data.subject).toMatch(/Tessa/);
      expect(updateCall[0].data.status).toBe('edited');
      expect(updateCall[0].data.editedAt).toBeInstanceOf(Date);
      expect(result).toEqual({ cohortDraftId: 'cohort-1', affected: 1, skipped: 0 });
    });
  });

  // ── sendCohortNow ──────────────────────────────────────────────────────────
  describe('sendCohortNow', () => {
    it('backdates deadline + flips mutable children to approved + enqueues off-schedule cron tick', async () => {
      prisma.cohortDraft.findFirst.mockResolvedValueOnce(makeCohort());
      prisma.draft.updateMany.mockResolvedValueOnce({ count: 4 });
      prisma.draft.count.mockResolvedValueOnce(4);

      const result = await service.sendCohortNow('founder-1', 'cohort-1');

      // Status flip + deadline backdate + force_send applied to every
      // mutable child. force_send tells the cron to bypass the quiet-hours
      // combiner so recipients in their local 22-08 window still ship.
      expect(prisma.draft.updateMany).toHaveBeenCalledWith({
        where: {
          cohortDraftId: 'cohort-1',
          status: { in: ['pending', 'approved', 'edited', 'postponed'] },
        },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: { status: 'approved', deadlineAt: expect.any(Date), forceSend: true },
      });
      // Off-schedule deadline-cron poke fired so the founder sees a flip to
      // auto_sent within seconds rather than within the next minute.
      expect(queueAdd).toHaveBeenCalledWith(
        'drafts-deadline-tick',
        {},
        expect.objectContaining({ removeOnComplete: 50, removeOnFail: 100 }),
      );
      expect(result).toEqual({ cohortDraftId: 'cohort-1', affected: 4, skipped: 0 });
    });

    it('does NOT enqueue the off-schedule cron when no drafts were affected (all terminal)', async () => {
      prisma.cohortDraft.findFirst.mockResolvedValueOnce(makeCohort());
      prisma.draft.updateMany.mockResolvedValueOnce({ count: 0 });
      prisma.draft.count.mockResolvedValueOnce(3);

      const result = await service.sendCohortNow('founder-1', 'cohort-1');

      expect(queueAdd).not.toHaveBeenCalled();
      expect(result).toEqual({ cohortDraftId: 'cohort-1', affected: 0, skipped: 3 });
    });

    it('does NOT fail when the off-schedule queue enqueue throws — falls back to regular tick', async () => {
      prisma.cohortDraft.findFirst.mockResolvedValueOnce(makeCohort());
      prisma.draft.updateMany.mockResolvedValueOnce({ count: 2 });
      prisma.draft.count.mockResolvedValueOnce(2);
      queueAdd.mockRejectedValueOnce(new Error('Redis down'));

      const result = await service.sendCohortNow('founder-1', 'cohort-1');

      // Status flip persisted; only the optional poke failed.
      expect(prisma.draft.updateMany).toHaveBeenCalled();
      expect(result).toEqual({ cohortDraftId: 'cohort-1', affected: 2, skipped: 0 });
    });
  });

  // ── stats ──────────────────────────────────────────────────────────────────
  describe('stats', () => {
    it('aggregates child draft counts by bucket plus reply count via Reply.draftId IN (...)', async () => {
      prisma.cohortDraft.findFirst.mockResolvedValueOnce(makeCohort());
      prisma.draft.findMany.mockResolvedValueOnce([
        { id: 'd1', status: DraftStatus.pending },
        { id: 'd2', status: DraftStatus.approved },
        { id: 'd3', status: DraftStatus.auto_sent },
        { id: 'd4', status: DraftStatus.skipped },
      ]);
      prisma.reply.count.mockResolvedValueOnce(2);

      const result = await service.stats('founder-1', 'cohort-1');

      expect(result).toEqual({
        cohortDraftId: 'cohort-1',
        recipients: 4,
        pending: 2,
        sent: 1,
        skipped: 1,
        replies: 2,
      });
      expect(prisma.reply.count).toHaveBeenCalledWith({
        where: { draftId: { in: ['d1', 'd2', 'd3', 'd4'] } },
      });
    });
  });
});
