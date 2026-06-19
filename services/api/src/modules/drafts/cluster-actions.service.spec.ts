import { NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { ClusterActionsService } from './cluster-actions.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { QueueName } from '../../queues/queue-names.js';

const FOUNDER = 'founder-1';
const PROJECT = '00000000-0000-4000-a000-000000000001';

describe('ClusterActionsService', () => {
  let service: ClusterActionsService;
  let prisma: {
    project: { findFirst: jest.Mock };
    draft: { updateMany: jest.Mock; findMany: jest.Mock; update: jest.Mock };
  };
  let queueAdd: jest.Mock;

  beforeEach(async () => {
    prisma = {
      project: { findFirst: jest.fn().mockResolvedValue({ id: PROJECT }) },
      draft: {
        updateMany: jest.fn().mockResolvedValue({ count: 174 }),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    queueAdd = jest.fn().mockResolvedValue({ id: 'mock-job-1' });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ClusterActionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: getQueueToken(QueueName.DraftsDeadline), useValue: { add: queueAdd } },
      ],
    }).compile();
    service = module.get(ClusterActionsService);
  });

  describe('approveCluster', () => {
    it('updateMany scoped to (projectId, triggerRule, status) → approved; returns affected', async () => {
      const res = await service.approveCluster(FOUNDER, PROJECT, {
        triggerRule: 'onboarding_stall',
        status: 'pending',
      });
      expect(prisma.draft.updateMany).toHaveBeenCalledWith({
        where: { projectId: PROJECT, triggerRule: 'onboarding_stall', status: 'pending' },
        data: { status: 'approved' },
      });
      expect(res).toEqual({ triggerRule: 'onboarding_stall', status: 'pending', affected: 174 });
    });

    it('rejects a terminal source status with 422 invalid_transition', async () => {
      await expect(
        service.approveCluster(FOUNDER, PROJECT, {
          triggerRule: 'onboarding_stall',
          status: 'auto_sent',
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(prisma.draft.updateMany).not.toHaveBeenCalled();
    });

    it('throws project_not_found when the founder does not own the project', async () => {
      prisma.project.findFirst.mockResolvedValue(null);
      await expect(
        service.approveCluster(FOUNDER, PROJECT, {
          triggerRule: 'onboarding_stall',
          status: 'pending',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.draft.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('skipCluster', () => {
    it('updateMany → skipped with skippedAt set', async () => {
      prisma.draft.updateMany.mockResolvedValue({ count: 3 });
      const res = await service.skipCluster(FOUNDER, PROJECT, {
        triggerRule: 'onboarding_stall',
        status: 'pending',
      });
      const updateManyCalls = prisma.draft.updateMany.mock.calls as Array<
        [
          {
            where: { projectId: string; triggerRule: string; status: string };
            data: { status: string; skippedAt: Date };
          },
        ]
      >;
      const call = updateManyCalls[0][0];
      expect(call.where).toEqual({
        projectId: PROJECT,
        triggerRule: 'onboarding_stall',
        status: 'pending',
      });
      expect(call.data.status).toBe('skipped');
      expect(call.data.skippedAt).toBeInstanceOf(Date);
      expect(res.affected).toBe(3);
    });
  });

  describe('postponeCluster', () => {
    it('bumps deadline_at by hours and flips status → postponed per matching row', async () => {
      const future = new Date(Date.now() + 60 * 60 * 1000);
      prisma.draft.findMany.mockResolvedValue([
        { id: 'd1', deadlineAt: future },
        { id: 'd2', deadlineAt: null },
      ]);
      const res = await service.postponeCluster(FOUNDER, PROJECT, {
        triggerRule: 'onboarding_stall',
        status: 'pending',
        hours: 2,
      });
      expect(prisma.draft.findMany).toHaveBeenCalledWith({
        where: { projectId: PROJECT, triggerRule: 'onboarding_stall', status: 'pending' },
        select: { id: true, deadlineAt: true },
      });
      expect(prisma.draft.update).toHaveBeenCalledTimes(2);
      const updateCalls = prisma.draft.update.mock.calls as Array<
        [{ where: { id: string }; data: { status: string; deadlineAt: Date; postponedAt: Date } }]
      >;
      const d1 = updateCalls[0][0];
      expect(d1.where).toEqual({ id: 'd1' });
      expect(d1.data.status).toBe('postponed');
      expect(d1.data.deadlineAt).toBeInstanceOf(Date);
      expect(res.affected).toBe(2);
    });

    it('rejects postpone from a non-postponable status with 422', async () => {
      await expect(
        service.postponeCluster(FOUNDER, PROJECT, {
          triggerRule: 'onboarding_stall',
          status: 'approved',
          hours: 2,
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(prisma.draft.findMany).not.toHaveBeenCalled();
    });
  });

  describe('sendNowCluster', () => {
    it('sets approved + deadlineAt=now + forceSend=true on matching drafts and enqueues off-schedule tick', async () => {
      prisma.draft.updateMany.mockResolvedValue({ count: 3 });

      const before = Date.now();
      const res = await service.sendNowCluster(FOUNDER, PROJECT, {
        triggerRule: 'onboarding_stall',
        status: 'pending',
      });
      const after = Date.now();

      const updateManyArgs = (
        prisma.draft.updateMany.mock.calls as Array<
          [
            {
              where: { projectId: string; triggerRule: string; status: string };
              data: { status: string; deadlineAt: Date; forceSend: boolean };
            },
          ]
        >
      )[0][0];

      expect(updateManyArgs.where).toEqual({
        projectId: PROJECT,
        triggerRule: 'onboarding_stall',
        status: 'pending',
      });
      expect(updateManyArgs.data.status).toBe('approved');
      expect(updateManyArgs.data.forceSend).toBe(true);
      expect(updateManyArgs.data.deadlineAt.getTime()).toBeGreaterThanOrEqual(before);
      expect(updateManyArgs.data.deadlineAt.getTime()).toBeLessThanOrEqual(after);

      // Off-schedule deadline-cron tick enqueued.
      expect(queueAdd).toHaveBeenCalledWith(
        'drafts-deadline-tick',
        {},
        expect.objectContaining({ removeOnComplete: 50, removeOnFail: 100 }),
      );

      expect(res).toEqual({ triggerRule: 'onboarding_stall', status: 'pending', affected: 3 });
    });

    it('does NOT enqueue the off-schedule tick when no drafts matched', async () => {
      prisma.draft.updateMany.mockResolvedValue({ count: 0 });

      const res = await service.sendNowCluster(FOUNDER, PROJECT, {
        triggerRule: 'onboarding_stall',
        status: 'pending',
      });

      expect(queueAdd).not.toHaveBeenCalled();
      expect(res.affected).toBe(0);
    });

    it('does NOT fail when the off-schedule queue enqueue throws — falls back to regular tick', async () => {
      prisma.draft.updateMany.mockResolvedValue({ count: 2 });
      queueAdd.mockRejectedValueOnce(new Error('Redis down'));

      const res = await service.sendNowCluster(FOUNDER, PROJECT, {
        triggerRule: 'onboarding_stall',
        status: 'pending',
      });

      // DB mutation persisted despite queue failure.
      expect(prisma.draft.updateMany).toHaveBeenCalled();
      expect(res.affected).toBe(2);
    });

    it('rejects a terminal source status with 422 invalid_transition', async () => {
      await expect(
        service.sendNowCluster(FOUNDER, PROJECT, {
          triggerRule: 'onboarding_stall',
          status: 'auto_sent',
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(prisma.draft.updateMany).not.toHaveBeenCalled();
    });

    it('throws project_not_found when the founder does not own the project', async () => {
      prisma.project.findFirst.mockResolvedValue(null);
      await expect(
        service.sendNowCluster(FOUNDER, PROJECT, {
          triggerRule: 'onboarding_stall',
          status: 'pending',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.draft.updateMany).not.toHaveBeenCalled();
    });
  });
});
