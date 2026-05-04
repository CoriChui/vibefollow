import { PreconditionFailedException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { SequenceEnrollmentService } from './sequence-enrollment.service.js';
import { PrismaService } from '../../database/prisma.service.js';

const baseSequence = {
  id: 'seq-1',
  projectId: 'proj-1',
  steps: [{ id: 'step-1', delayHours: 2 }],
};

const mockPrisma = {
  sequence: { findFirst: jest.fn() },
  sequenceEnrollment: {
    findFirst: jest.fn(),
    create: jest.fn(),
    updateMany: jest.fn(),
  },
  $transaction: jest.fn(),
};

describe('SequenceEnrollmentService', () => {
  let service: SequenceEnrollmentService;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [SequenceEnrollmentService, { provide: PrismaService, useValue: mockPrisma }],
    }).compile();

    service = module.get<SequenceEnrollmentService>(SequenceEnrollmentService);
  });

  describe('enroll()', () => {
    const opts = { projectId: 'proj-1', sequenceId: 'seq-1', trackedUserId: 'user-1' };

    it('returns enrolled result when no existing active enrollment', async () => {
      mockPrisma.sequence.findFirst.mockResolvedValue(baseSequence);

      // Transaction: no existing, create succeeds
      mockPrisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          sequenceEnrollment: {
            findFirst: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockResolvedValue({ id: 'enroll-1' }),
          },
        };
        return fn(tx);
      });

      const result = await service.enroll(opts);

      expect(result.result).toBe('enrolled');
      if (result.result === 'enrolled') {
        expect(result.enrollmentId).toBe('enroll-1');
        expect(result.firstSendAt).toBeInstanceOf(Date);
      }
    });

    it('returns already_enrolled when an active enrollment exists', async () => {
      mockPrisma.sequence.findFirst.mockResolvedValue(baseSequence);

      mockPrisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          sequenceEnrollment: {
            findFirst: jest.fn().mockResolvedValue({ id: 'existing-1', sequenceId: 'seq-other' }),
            create: jest.fn(),
          },
        };
        return fn(tx);
      });

      const result = await service.enroll(opts);

      expect(result.result).toBe('already_enrolled');
      if (result.result === 'already_enrolled') {
        expect(result.conflictingSequenceId).toBe('seq-other');
      }
    });

    it('returns already_enrolled on P2002 race condition', async () => {
      mockPrisma.sequence.findFirst.mockResolvedValue(baseSequence);

      const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '5.0.0',
      });

      mockPrisma.$transaction.mockRejectedValue(p2002);
      mockPrisma.sequenceEnrollment.findFirst.mockResolvedValue({ sequenceId: 'seq-other' });

      const result = await service.enroll(opts);

      expect(result.result).toBe('already_enrolled');
    });
  });

  describe('enroll() x2 same user → already_enrolled + conflictingSequenceId', () => {
    it('second enroll for same (projectId, trackedUserId) returns already_enrolled', async () => {
      mockPrisma.sequence.findFirst.mockResolvedValue(baseSequence);

      // First call: no existing, succeeds
      mockPrisma.$transaction
        .mockImplementationOnce(async (fn: (tx: unknown) => Promise<unknown>) => {
          const tx = {
            sequenceEnrollment: {
              findFirst: jest.fn().mockResolvedValue(null),
              create: jest.fn().mockResolvedValue({ id: 'enroll-1' }),
            },
          };
          return fn(tx);
        })
        // Second call: finds existing
        .mockImplementationOnce(async (fn: (tx: unknown) => Promise<unknown>) => {
          const tx = {
            sequenceEnrollment: {
              findFirst: jest.fn().mockResolvedValue({ id: 'enroll-1', sequenceId: 'seq-1' }),
              create: jest.fn(),
            },
          };
          return fn(tx);
        });

      await service.enroll({ projectId: 'proj-1', sequenceId: 'seq-1', trackedUserId: 'user-1' });
      const second = await service.enroll({
        projectId: 'proj-1',
        sequenceId: 'seq-1',
        trackedUserId: 'user-1',
      });

      expect(second.result).toBe('already_enrolled');
      if (second.result === 'already_enrolled') {
        expect(second.conflictingSequenceId).toBe('seq-1');
      }
    });
  });

  describe('reEnroll()', () => {
    const opts = {
      projectId: 'proj-1',
      sequenceId: 'seq-1',
      trackedUserId: 'user-1',
      confirmationToken: 'valid-token-xyz',
    };

    it('throws PreconditionFailedException without confirmationToken', async () => {
      await expect(service.reEnroll({ ...opts, confirmationToken: '' })).rejects.toThrow(
        PreconditionFailedException,
      );
    });

    it('exits prior enrollment with reason=superseded and inserts new in same tx', async () => {
      mockPrisma.sequence.findFirst.mockResolvedValue(baseSequence);

      const newEnrollment = { id: 'enroll-new', sequenceId: 'seq-1', projectId: 'proj-1' };

      mockPrisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
        const updateMany = jest.fn().mockResolvedValue({ count: 1 });
        const create = jest.fn().mockResolvedValue(newEnrollment);
        const tx = {
          sequenceEnrollment: { updateMany, create },
        };
        const result = await fn(tx);
        // Assert updateMany was called with exitReason='superseded'
        expect(updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
            data: expect.objectContaining({ exitReason: 'superseded' }),
          }),
        );
        return result;
      });

      const result = await service.reEnroll(opts);

      expect(result.result).toBe('enrolled');
      if (result.result === 'enrolled') {
        expect(result.enrollmentId).toBe('enroll-new');
      }
    });
  });

  describe('pauseSequence()', () => {
    it('bulk-updates nextSendAt=NULL for active enrollments', async () => {
      mockPrisma.sequenceEnrollment.updateMany.mockResolvedValue({ count: 7 });

      const result = await service.pauseSequence('proj-1', 'seq-1');

      expect(result.pausedCount).toBe(7);
      expect(mockPrisma.sequenceEnrollment.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { nextSendAt: null },
        }),
      );
    });
  });

  describe('resumeSequence()', () => {
    it('sets nextSendAt=now for paused enrollments (those with nextSendAt=NULL)', async () => {
      mockPrisma.sequenceEnrollment.updateMany.mockResolvedValue({ count: 4 });

      const result = await service.resumeSequence('proj-1', 'seq-1');

      expect(result.resumedCount).toBe(4);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment
      const call = mockPrisma.sequenceEnrollment.updateMany.mock.calls[0][0];
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      expect(call.where.nextSendAt).toBe(null);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      expect(call.data.nextSendAt).toBeInstanceOf(Date);
    });
  });
});
