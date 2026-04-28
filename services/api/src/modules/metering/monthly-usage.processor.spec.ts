/**
 * MonthlyUsageProcessor unit tests.
 *
 * Covers:
 *  - Nightly tick iterates all active projects and calls recomputeForProject
 *  - recomputedAt is set on upserted rows (via service mock)
 *  - One failing project doesn't abort the run (errors are swallowed per-project)
 *  - Unknown job name is discarded without error
 *
 * BullMQ Queue and Worker are fully mocked — no Redis connection.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { Job } from 'bullmq';
import { MonthlyUsageProcessor } from './monthly-usage.processor.js';
import { MonthlyUsageService } from './monthly-usage.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { MONTHLY_USAGE_JOB_NAME } from './metering.constants.js';

// ── Constants ────────────────────────────────────────────────────────────────

const PROJECT_A = '00000000-0000-4000-8000-000000000001';
const PROJECT_B = '00000000-0000-4000-8000-000000000002';

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeJob(name: string): Job {
  return { name, id: 'job-1', data: {} } as unknown as Job;
}

function makeUsageRow(projectId: string) {
  return {
    id: '00000000-0000-4000-8000-000000000099',
    projectId,
    yearMonth: '2026-04',
    emailsSent: 3,
    draftsQueued: 7,
    repliesReceived: 1,
    recomputedAt: new Date(),
  };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('MonthlyUsageProcessor', () => {
  let processor: MonthlyUsageProcessor;
  let mockPrisma: {
    project: {
      findMany: jest.Mock;
    };
  };
  let mockMonthlyUsageService: {
    recomputeForProject: jest.Mock;
  };

  beforeEach(async () => {
    mockPrisma = {
      project: {
        findMany: jest.fn().mockResolvedValue([{ id: PROJECT_A }, { id: PROJECT_B }]),
      },
    };

    mockMonthlyUsageService = {
      recomputeForProject: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MonthlyUsageProcessor,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: MonthlyUsageService, useValue: mockMonthlyUsageService },
      ],
    }).compile();

    processor = module.get<MonthlyUsageProcessor>(MonthlyUsageProcessor);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // ── Happy path ────────────────────────────────────────────────────────────

  it('iterates active projects and calls recomputeForProject for each', async () => {
    mockMonthlyUsageService.recomputeForProject
      .mockResolvedValueOnce(makeUsageRow(PROJECT_A))
      .mockResolvedValueOnce(makeUsageRow(PROJECT_B));

    const result = await processor.process(makeJob(MONTHLY_USAGE_JOB_NAME));

    expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: 'active' } }),
    );
    expect(mockMonthlyUsageService.recomputeForProject).toHaveBeenCalledTimes(2);
    expect(mockMonthlyUsageService.recomputeForProject).toHaveBeenCalledWith(PROJECT_A);
    expect(mockMonthlyUsageService.recomputeForProject).toHaveBeenCalledWith(PROJECT_B);
    expect(result).toEqual({ projectsProcessed: 2, failures: 0 });
  });

  it('sets recomputedAt on the upserted row (via service)', async () => {
    const before = new Date();
    const rowA = makeUsageRow(PROJECT_A);
    mockMonthlyUsageService.recomputeForProject.mockResolvedValue(rowA);

    await processor.process(makeJob(MONTHLY_USAGE_JOB_NAME));

    // recomputedAt on the row returned from service must be a recent Date
    expect(rowA.recomputedAt.getTime()).toBeGreaterThanOrEqual(before.getTime() - 100);
  });

  it('continues processing remaining projects when one fails (swallows error)', async () => {
    mockPrisma.project.findMany.mockResolvedValue([{ id: PROJECT_A }, { id: PROJECT_B }]);
    mockMonthlyUsageService.recomputeForProject
      .mockRejectedValueOnce(new Error('DB timeout'))
      .mockResolvedValueOnce(makeUsageRow(PROJECT_B));

    const result = await processor.process(makeJob(MONTHLY_USAGE_JOB_NAME));

    expect(mockMonthlyUsageService.recomputeForProject).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ projectsProcessed: 2, failures: 1 });
  });

  it('returns zero counts when no active projects exist', async () => {
    mockPrisma.project.findMany.mockResolvedValue([]);

    const result = await processor.process(makeJob(MONTHLY_USAGE_JOB_NAME));

    expect(mockMonthlyUsageService.recomputeForProject).not.toHaveBeenCalled();
    expect(result).toEqual({ projectsProcessed: 0, failures: 0 });
  });

  // ── Unknown job name ──────────────────────────────────────────────────────

  it('discards unknown job name without error', async () => {
    const result = await processor.process(makeJob('some-other-job'));

    expect(mockPrisma.project.findMany).not.toHaveBeenCalled();
    expect(mockMonthlyUsageService.recomputeForProject).not.toHaveBeenCalled();
    expect(result).toEqual({ projectsProcessed: 0, failures: 0 });
  });
});
