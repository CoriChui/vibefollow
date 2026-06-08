/**
 * DraftActionsService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DraftStatus } from '@prisma/client';
import { DraftActionsService } from './drafts.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import * as combiner from './quiet-hours.combiner.js';
import { DateTime } from 'luxon';

// Hoist-mocked at module level so swc-jest's frozen namespace exports
// can still be intercepted. Each test customises the return value via
// `combineQuietHoursMock.mockReturnValue(...)`. jest.spyOn against the
// namespace would fail under @swc/jest because its CommonJS output
// emits `Object.defineProperty(exports, …, { configurable: false })`.
jest.mock('./quiet-hours.combiner.js', () => ({
  combineQuietHours: jest.fn(),
}));
const combineQuietHoursMock = combiner.combineQuietHours as jest.Mock;

// ─── Mocks ───────────────────────────────────────────────────────────────────

function makePrismaMock() {
  return {
    project: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
    },
    draft: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
      groupBy: jest.fn(),
    },
    trackedUser: {
      findUnique: jest.fn(),
    },
    draftEditAudit: {
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  };
}

function makeDraft(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: 'draft-1',
    projectId: 'project-1',
    trackedUserId: 'user-1',
    triggerRule: 'welcome',
    status: DraftStatus.pending,
    subject: 'Hello',
    bodyHtml: '<p>Hello</p>',
    bodyText: 'Hello',
    ctaText: 'Click here',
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
    ...overrides,
  };
}

function makeProject(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: 'project-1',
    founderId: 'founder-1',
    name: 'Test Project',
    timezone: 'UTC',
    setting: {
      quietHoursStart: 22,
      quietHoursEnd: 8,
    },
    ...overrides,
  };
}

// ─── Test suite ───────────────────────────────────────────────────────────────

describe('DraftActionsService', () => {
  let service: DraftActionsService;
  let prisma: ReturnType<typeof makePrismaMock>;

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma = makePrismaMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [DraftActionsService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<DraftActionsService>(DraftActionsService);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // listForProject
  // ───────────────────────────────────────────────────────────────────────────

  describe('listForProject', () => {
    it('returns paginated drafts when founder owns the project', async () => {
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });
      const drafts = [makeDraft(), makeDraft({ id: 'draft-2' })];
      prisma.draft.findMany.mockResolvedValue(drafts);
      prisma.draft.count.mockResolvedValue(2);

      const result = await service.listForProject('founder-1', 'project-1', {
        offset: 0,
        limit: 50,
      });

      expect(result.data).toHaveLength(2);
      expect(result.meta.pagination.total).toBe(2);
      expect(result.meta.pagination.offset).toBe(0);
      expect(result.meta.pagination.limit).toBe(50);
    });

    it('throws NotFoundException when founder does not own the project', async () => {
      prisma.project.findFirst.mockResolvedValue(null);

      await expect(
        service.listForProject('other-founder', 'project-1', { offset: 0, limit: 50 }),
      ).rejects.toThrow(NotFoundException);
    });

    it('filters by status when provided', async () => {
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });
      prisma.draft.findMany.mockResolvedValue([]);
      prisma.draft.count.mockResolvedValue(0);

      await service.listForProject('founder-1', 'project-1', {
        status: DraftStatus.pending,
        offset: 0,
        limit: 50,
      });

      // Verify the where clause includes the status filter.
      const findManyCalls = prisma.draft.findMany.mock.calls as Array<
        [{ where: { status?: DraftStatus } }]
      >;
      expect(findManyCalls[0][0].where.status).toBe(DraftStatus.pending);
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // approve
  // ───────────────────────────────────────────────────────────────────────────

  describe('approve', () => {
    it('transitions pending → approved (happy path)', async () => {
      const draft = makeDraft({ status: DraftStatus.pending });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });
      const approved = { ...draft, status: DraftStatus.approved };
      prisma.draft.update.mockResolvedValue(approved);

      const result = await service.approve('founder-1', 'draft-1');

      expect(result.status).toBe(DraftStatus.approved);
      expect(prisma.draft.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { status: DraftStatus.approved } }),
      );
    });

    it('transitions edited → approved', async () => {
      const draft = makeDraft({ status: DraftStatus.edited });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });
      prisma.draft.update.mockResolvedValue({ ...draft, status: DraftStatus.approved });

      const result = await service.approve('founder-1', 'draft-1');
      expect(result.status).toBe(DraftStatus.approved);
    });

    // Regression for 2026-05-25: the original state machine omitted
    // `escalated` from approve's allowed-status list, which broke the
    // queue's Needs-review tab (every Approve click hit a 422). The
    // founder reviewing an escalated draft and clicking Approve is the
    // entire point of that tab.
    it('transitions escalated → approved', async () => {
      const draft = makeDraft({ status: DraftStatus.escalated });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });
      prisma.draft.update.mockResolvedValue({ ...draft, status: DraftStatus.approved });

      const result = await service.approve('founder-1', 'draft-1');
      expect(result.status).toBe(DraftStatus.approved);
    });

    it('is idempotent — re-approving an already-approved draft returns the draft without update', async () => {
      const draft = makeDraft({ status: DraftStatus.approved });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });

      const result = await service.approve('founder-1', 'draft-1');

      expect(result.status).toBe(DraftStatus.approved);
      expect(prisma.draft.update).not.toHaveBeenCalled();
    });

    it('throws 422 when trying to approve a skipped draft', async () => {
      const draft = makeDraft({ status: DraftStatus.skipped });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });

      await expect(service.approve('founder-1', 'draft-1')).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('throws 422 when trying to approve an auto_sent draft', async () => {
      const draft = makeDraft({ status: DraftStatus.auto_sent });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });

      await expect(service.approve('founder-1', 'draft-1')).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('throws 422 when trying to approve an expired draft', async () => {
      const draft = makeDraft({ status: DraftStatus.expired });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });

      await expect(service.approve('founder-1', 'draft-1')).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('throws 404 when the draft does not exist', async () => {
      prisma.draft.findUnique.mockResolvedValue(null);

      await expect(service.approve('founder-1', 'missing-draft')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws 404 when founder does not own the project', async () => {
      const draft = makeDraft({ status: DraftStatus.pending });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue(null); // ownership check fails

      await expect(service.approve('other-founder', 'draft-1')).rejects.toThrow(NotFoundException);
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // edit
  // ───────────────────────────────────────────────────────────────────────────

  describe('edit', () => {
    it('transitions pending → edited and writes DraftEditAudit with diff', async () => {
      const draft = makeDraft({ status: DraftStatus.pending, subject: 'Old subject' });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });

      const edited = { ...draft, status: DraftStatus.edited, subject: 'New subject' };
      // Simulate $transaction: receives an array of Promises, resolves them all.
      // The service passes [draft.update(...), draftEditAudit.create(...)].
      prisma.$transaction.mockImplementation((ops: Promise<unknown>[]) => Promise.all(ops));
      // Mock the individual calls that the service issues inside the transaction.
      prisma.draft.update.mockResolvedValue(edited);
      prisma.draftEditAudit.create.mockResolvedValue({ id: 'audit-1' });

      const result = await service.edit('founder-1', 'draft-1', { subject: 'New subject' });

      expect(result.status).toBe(DraftStatus.edited);
      // The $transaction should have been called.
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('transitions approved → edited', async () => {
      const draft = makeDraft({ status: DraftStatus.approved });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });

      const edited = { ...draft, status: DraftStatus.edited };
      prisma.$transaction.mockImplementation((ops: Promise<unknown>[]) => Promise.all(ops));
      prisma.draft.update.mockResolvedValue(edited);
      prisma.draftEditAudit.create.mockResolvedValue({ id: 'audit-1' });

      const result = await service.edit('founder-1', 'draft-1', { bodyText: 'New body' });
      expect(result.status).toBe(DraftStatus.edited);
    });

    // Same regression scope as approve (2026-05-25) — see comment there.
    it('transitions escalated → edited', async () => {
      const draft = makeDraft({ status: DraftStatus.escalated });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });

      const edited = { ...draft, status: DraftStatus.edited };
      prisma.$transaction.mockImplementation((ops: Promise<unknown>[]) => Promise.all(ops));
      prisma.draft.update.mockResolvedValue(edited);
      prisma.draftEditAudit.create.mockResolvedValue({ id: 'audit-1' });

      const result = await service.edit('founder-1', 'draft-1', { subject: 'Reviewed' });
      expect(result.status).toBe(DraftStatus.edited);
    });

    it('throws 422 when trying to edit a skipped draft', async () => {
      const draft = makeDraft({ status: DraftStatus.skipped });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });

      await expect(service.edit('founder-1', 'draft-1', { subject: 'X' })).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('throws 404 when founder does not own the project', async () => {
      const draft = makeDraft({ status: DraftStatus.pending });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue(null);

      await expect(service.edit('other-founder', 'draft-1', { subject: 'X' })).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // postpone
  // ───────────────────────────────────────────────────────────────────────────

  describe('postpone', () => {
    it('transitions pending → postponed and bumps deadline_at via combineQuietHours', async () => {
      const draft = makeDraft({ status: DraftStatus.pending });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });
      prisma.project.findUnique.mockResolvedValue(makeProject());
      prisma.trackedUser.findUnique.mockResolvedValue({ timezone: null });

      const fixedNow = new Date('2024-06-15T14:00:00Z');
      jest.useFakeTimers();
      jest.setSystemTime(fixedNow);

      // Mock combineQuietHours via the hoisted module mock at the top of
      // this file — see the `jest.mock('./quiet-hours.combiner.js', …)`
      // call near the imports for the rationale.
      const expectedDeadline = DateTime.fromISO('2024-06-15T16:00:00Z');
      combineQuietHoursMock.mockReturnValue(expectedDeadline);

      const postponed = {
        ...draft,
        status: DraftStatus.postponed,
        deadlineAt: expectedDeadline.toJSDate(),
        postponedAt: fixedNow,
      };
      prisma.draft.update.mockResolvedValue(postponed);

      const result = await service.postpone('founder-1', 'draft-1', { hours: 2 });

      expect(combineQuietHoursMock).toHaveBeenCalled();
      expect(result.status).toBe(DraftStatus.postponed);
      // Verify update was called with correct data.
      const updateCalls = prisma.draft.update.mock.calls as Array<
        [{ where: { id: string }; data: { status: DraftStatus; deadlineAt: Date } }]
      >;
      expect(updateCalls[0][0].data.status).toBe(DraftStatus.postponed);
      expect(updateCalls[0][0].data.deadlineAt).toEqual(expectedDeadline.toJSDate());

      combineQuietHoursMock.mockReset();
      jest.useRealTimers();
    });

    it('throws 422 when trying to postpone an already-postponed draft', async () => {
      const draft = makeDraft({ status: DraftStatus.postponed });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });

      await expect(service.postpone('founder-1', 'draft-1', { hours: 2 })).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('throws 404 when founder does not own the project', async () => {
      const draft = makeDraft({ status: DraftStatus.pending });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue(null);

      await expect(service.postpone('other-founder', 'draft-1', { hours: 2 })).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // skip
  // ───────────────────────────────────────────────────────────────────────────

  describe('skip', () => {
    it('transitions pending → skipped', async () => {
      const draft = makeDraft({ status: DraftStatus.pending });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });
      const skipped = { ...draft, status: DraftStatus.skipped, skippedAt: new Date() };
      prisma.draft.update.mockResolvedValue(skipped);

      const result = await service.skip('founder-1', 'draft-1');

      expect(result.status).toBe(DraftStatus.skipped);
    });

    it('transitions approved → skipped', async () => {
      const draft = makeDraft({ status: DraftStatus.approved });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });
      const skipped = { ...draft, status: DraftStatus.skipped };
      prisma.draft.update.mockResolvedValue(skipped);

      const result = await service.skip('founder-1', 'draft-1');
      expect(result.status).toBe(DraftStatus.skipped);
    });

    it('transitions edited → skipped', async () => {
      const draft = makeDraft({ status: DraftStatus.edited });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });
      const skipped = { ...draft, status: DraftStatus.skipped };
      prisma.draft.update.mockResolvedValue(skipped);

      const result = await service.skip('founder-1', 'draft-1');
      expect(result.status).toBe(DraftStatus.skipped);
    });

    it('never persists sentAt on skip', async () => {
      const draft = makeDraft({ status: DraftStatus.pending });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });
      const skipped = { ...draft, status: DraftStatus.skipped, skippedAt: new Date() };
      prisma.draft.update.mockResolvedValue(skipped);

      await service.skip('founder-1', 'draft-1');

      const updateCall = (
        prisma.draft.update.mock.calls as Array<[{ data: Record<string, unknown> }]>
      )[0][0];
      expect(updateCall.data).not.toHaveProperty('sentAt');
    });

    it('throws 422 when trying to skip an auto_sent draft', async () => {
      const draft = makeDraft({ status: DraftStatus.auto_sent });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });

      await expect(service.skip('founder-1', 'draft-1')).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('throws 422 when trying to skip an expired draft', async () => {
      const draft = makeDraft({ status: DraftStatus.expired });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue({ id: 'project-1' });

      await expect(service.skip('founder-1', 'draft-1')).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('throws 404 when founder does not own the project', async () => {
      const draft = makeDraft({ status: DraftStatus.pending });
      prisma.draft.findUnique.mockResolvedValue(draft);
      prisma.project.findFirst.mockResolvedValue(null);

      await expect(service.skip('other-founder', 'draft-1')).rejects.toThrow(NotFoundException);
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // clusterCountsForProject
  // ───────────────────────────────────────────────────────────────────────────

  describe('clusterCountsForProject', () => {
    it('returns per (triggerRule, status) counts for an owned project', async () => {
      prisma.project.findFirst.mockResolvedValue({ id: 'proj-1' });
      prisma.draft.groupBy.mockResolvedValue([
        { triggerRule: 'onboarding_stall', status: 'pending', _count: { _all: 174 } },
        { triggerRule: 'renewal_reminder', status: 'escalated', _count: { _all: 1 } },
      ]);

      const result = await service.clusterCountsForProject('founder-1', 'proj-1');

      expect(prisma.draft.groupBy).toHaveBeenCalledWith({
        by: ['triggerRule', 'status'],
        where: { projectId: 'proj-1' },
        _count: { _all: true },
      });
      expect(result).toEqual([
        { triggerRule: 'onboarding_stall', status: 'pending', count: 174 },
        { triggerRule: 'renewal_reminder', status: 'escalated', count: 1 },
      ]);
    });

    it('throws project_not_found when the founder does not own the project', async () => {
      prisma.project.findFirst.mockResolvedValue(null);
      await expect(service.clusterCountsForProject('founder-1', 'proj-x')).rejects.toMatchObject({
        response: { code: 'project_not_found' },
      });
    });
  });
});
