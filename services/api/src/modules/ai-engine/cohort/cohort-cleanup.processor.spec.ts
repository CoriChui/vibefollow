/**
 * CohortCleanupProcessor unit tests.
 *
 * Verifies the SQL branches via mocked Prisma:
 *   - Delete eligible rows + report count.
 *   - Skip rows still referenced by recent drafts.
 *   - Discard unknown job names.
 */

import { Test, TestingModule } from '@nestjs/testing';
import type { Job } from 'bullmq';
import { CohortCleanupProcessor, COHORT_CLEANUP_JOB_NAME } from './cohort-cleanup.processor.js';
import { PrismaService } from '../../../database/prisma.service.js';

function makeJob(name: string): Job {
  return { name } as unknown as Job;
}

describe('CohortCleanupProcessor', () => {
  let processor: CohortCleanupProcessor;
  let prisma: { $queryRaw: jest.Mock };

  beforeEach(async () => {
    prisma = { $queryRaw: jest.fn() };
    const module: TestingModule = await Test.createTestingModule({
      providers: [CohortCleanupProcessor, { provide: PrismaService, useValue: prisma }],
    }).compile();
    processor = module.get(CohortCleanupProcessor);
  });

  it('discards unknown job names without touching the DB', async () => {
    const result = await processor.process(makeJob('rogue-job'));
    expect(result).toEqual({ deleted: 0, skipped: 0 });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('returns the deleted-row count and the skipped count', async () => {
    // First call returns deleted rows; second returns the COUNT of skipped.
    prisma.$queryRaw
      .mockResolvedValueOnce([{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }])
      .mockResolvedValueOnce([{ count: 5n }]);

    const result = await processor.process(makeJob(COHORT_CLEANUP_JOB_NAME));

    expect(result).toEqual({ deleted: 3, skipped: 5 });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('handles "nothing to delete" gracefully', async () => {
    prisma.$queryRaw
      .mockResolvedValueOnce([]) // no deletes
      .mockResolvedValueOnce([{ count: 0n }]); // no skips

    const result = await processor.process(makeJob(COHORT_CLEANUP_JOB_NAME));
    expect(result).toEqual({ deleted: 0, skipped: 0 });
  });

  it('returns 0/0 even if the skipped-count query yields no rows', async () => {
    // Defensive: $queryRaw COUNT should always return at least one row, but if
    // it ever returned empty (impossible in Postgres), don't crash.
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'c1' }]).mockResolvedValueOnce([]);

    const result = await processor.process(makeJob(COHORT_CLEANUP_JOB_NAME));
    expect(result).toEqual({ deleted: 1, skipped: 0 });
  });
});
