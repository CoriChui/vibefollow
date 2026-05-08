import {
  BadRequestException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SequencesService } from './sequences.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { AgentActionWriter } from '../chat/agent-action-writer.service.js';

const mockProjectsService = {
  getOwned: jest.fn(),
};

const mockPrisma = {
  template: { findFirst: jest.fn() },
  sequence: {
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
  },
  sequenceStep: { create: jest.fn() },
  sequenceEnrollment: {
    count: jest.fn(),
    updateMany: jest.fn(),
    groupBy: jest.fn().mockResolvedValue([]),
  },
  $transaction: jest.fn(),
};

const mockAgentActionWriter = {
  execute: jest.fn(),
};

describe('SequencesService', () => {
  let service: SequencesService;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SequencesService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ProjectsService, useValue: mockProjectsService },
        { provide: AgentActionWriter, useValue: mockAgentActionWriter },
      ],
    }).compile();

    service = module.get<SequencesService>(SequencesService);
  });

  describe('create()', () => {
    const baseOpts = {
      projectId: 'proj-1',
      founderId: 'founder-1',
      name: 'Welcome Flow',
      steps: [
        { templateId: 'tpl-1', delayHours: 2 },
        { templateId: 'tpl-2', delayHours: 24 },
      ],
    };

    it('throws BadRequestException if a templateId is not found in the project', async () => {
      mockProjectsService.getOwned.mockResolvedValue({ id: 'proj-1' });
      mockPrisma.template.findFirst.mockResolvedValue(null);

      await expect(service.create(baseOpts)).rejects.toThrow(BadRequestException);
    });

    it('throws UnprocessableEntityException if templateId exists but is not active', async () => {
      mockProjectsService.getOwned.mockResolvedValue({ id: 'proj-1' });
      mockPrisma.template.findFirst.mockResolvedValue({ id: 'tpl-1', status: 'draft' });

      await expect(service.create(baseOpts)).rejects.toThrow(UnprocessableEntityException);
    });

    it('creates a Sequence with steps via AgentActionWriter', async () => {
      mockProjectsService.getOwned.mockResolvedValue({ id: 'proj-1' });
      mockPrisma.template.findFirst.mockResolvedValue({ id: 'tpl-1', status: 'active' });

      const fakeSeq = { id: 'seq-1', projectId: 'proj-1', name: 'Welcome Flow', status: 'draft' };
      const fakeSteps = [
        { id: 'step-1', sequenceId: 'seq-1', position: 0, delayHours: 2, templateId: 'tpl-1' },
        { id: 'step-2', sequenceId: 'seq-1', position: 1, delayHours: 24, templateId: 'tpl-2' },
      ];
      const expectedResult = { ...fakeSeq, steps: fakeSteps };

      mockAgentActionWriter.execute.mockImplementation(
        async (opts: { mutator: (tx: unknown) => Promise<unknown> }) => {
          const fakeTx = {
            sequence: { create: jest.fn().mockResolvedValue(fakeSeq) },
            sequenceStep: {
              create: jest
                .fn()
                .mockResolvedValueOnce(fakeSteps[0])
                .mockResolvedValueOnce(fakeSteps[1]),
            },
          };
          const after = await opts.mutator(fakeTx);
          return { before: null, after, agentActionId: 'aa-1' };
        },
      );

      const result = await service.create(baseOpts);

      expect(result).toEqual(expectedResult);
      expect(mockAgentActionWriter.execute).toHaveBeenCalledTimes(1);
    });
  });

  describe('list()', () => {
    it('returns sequences with steps and a flattened enrollmentCount', async () => {
      const rows = [
        { id: 'seq-1', steps: [{ id: 's1' }], _count: { enrollments: 3 } },
        { id: 'seq-2', steps: [], _count: { enrollments: 0 } },
      ];
      mockPrisma.sequence.findMany.mockResolvedValue(rows);

      const result = await service.list('proj-1');
      expect(result).toEqual([
        { id: 'seq-1', steps: [{ id: 's1' }], enrollmentCount: 3 },
        { id: 'seq-2', steps: [], enrollmentCount: 0 },
      ]);
      expect(mockPrisma.sequence.findMany).toHaveBeenCalledWith({
        where: { projectId: 'proj-1' },
        orderBy: { createdAt: 'desc' },
        include: {
          steps: { orderBy: { position: 'asc' } },
          _count: { select: { enrollments: true } },
        },
      });
    });
  });

  describe('getDetail()', () => {
    it('throws NotFoundException if sequence not found', async () => {
      mockPrisma.sequence.findFirst.mockResolvedValue(null);

      await expect(service.getDetail('proj-1', 'seq-missing')).rejects.toThrow(NotFoundException);
    });

    it('returns sequence with steps, enrollmentCount, and per-step + outcome counts', async () => {
      const seq = { id: 'seq-1', projectId: 'proj-1', steps: [{ id: 'step-1' }] };
      mockPrisma.sequence.findFirst.mockResolvedValue(seq);
      mockPrisma.sequenceEnrollment.count
        // total
        .mockResolvedValueOnce(42)
        // completed
        .mockResolvedValueOnce(10)
        // exitedEarly
        .mockResolvedValueOnce(2);
      mockPrisma.sequenceEnrollment.groupBy.mockResolvedValue([
        { currentStep: 0, _count: { _all: 5 } },
        { currentStep: 1, _count: { _all: 25 } },
      ]);

      const result = await service.getDetail('proj-1', 'seq-1');
      expect(result.enrollmentCount).toBe(42);
      expect(result.steps).toEqual([{ id: 'step-1' }]);
      expect(result.enrolmentCounts.active).toBe(30);
      expect(result.enrolmentCounts.byStep).toEqual([
        { stepIndex: 0, count: 5 },
        { stepIndex: 1, count: 25 },
      ]);
      expect(result.enrolmentCounts.completed).toBe(10);
      expect(result.enrolmentCounts.exitedEarly).toBe(2);
    });
  });

  describe('activate()', () => {
    it('calls AgentActionWriter and flips status to active', async () => {
      mockProjectsService.getOwned.mockResolvedValue({ id: 'proj-1' });
      mockPrisma.sequence.findFirst.mockResolvedValue({ id: 'seq-1', status: 'draft' });
      mockAgentActionWriter.execute.mockImplementation(
        async (opts: { mutator: (tx: unknown) => Promise<unknown> }) => {
          const fakeTx = {
            sequence: { update: jest.fn().mockResolvedValue({ id: 'seq-1', status: 'active' }) },
            sequenceEnrollment: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
          };
          const after = await opts.mutator(fakeTx);
          return { before: { status: 'draft' }, after, agentActionId: 'aa-1' };
        },
      );

      await expect(service.activate('proj-1', 'founder-1', 'seq-1')).resolves.toBeUndefined();
    });
  });

  describe('pause()', () => {
    it('flips status to paused and nulls active enrollments nextSendAt', async () => {
      mockProjectsService.getOwned.mockResolvedValue({ id: 'proj-1' });
      mockPrisma.sequence.findFirst.mockResolvedValue({ id: 'seq-1', status: 'active' });
      mockAgentActionWriter.execute.mockImplementation(
        async (opts: { mutator: (tx: unknown) => Promise<unknown> }) => {
          const fakeTx = {
            sequence: { update: jest.fn().mockResolvedValue({ id: 'seq-1', status: 'paused' }) },
            sequenceEnrollment: { updateMany: jest.fn().mockResolvedValue({ count: 3 }) },
          };
          const after = await opts.mutator(fakeTx);
          return { before: { status: 'active' }, after, agentActionId: 'aa-1' };
        },
      );

      await expect(service.pause('proj-1', 'founder-1', 'seq-1')).resolves.toBeUndefined();
    });
  });

  describe('resume()', () => {
    it('flips status to active and sets nextSendAt=now for paused enrollments', async () => {
      mockProjectsService.getOwned.mockResolvedValue({ id: 'proj-1' });
      mockPrisma.sequence.findFirst.mockResolvedValue({ id: 'seq-1', status: 'paused' });
      mockAgentActionWriter.execute.mockImplementation(
        async (opts: { mutator: (tx: unknown) => Promise<unknown> }) => {
          const fakeTx = {
            sequence: { update: jest.fn().mockResolvedValue({ id: 'seq-1', status: 'active' }) },
            sequenceEnrollment: { updateMany: jest.fn().mockResolvedValue({ count: 5 }) },
          };
          const after = await opts.mutator(fakeTx);
          return { before: { status: 'paused' }, after, agentActionId: 'aa-1' };
        },
      );

      await expect(service.resume('proj-1', 'founder-1', 'seq-1')).resolves.toBeUndefined();
    });
  });
});
