/**
 * LifecycleSweeperProcessor unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { LifecycleSweeperProcessor } from './lifecycle-sweeper.processor.js';
import { PrismaService } from '../../database/prisma.service.js';

const FIXED_NOW = new Date('2024-06-01T03:00:00.000Z');

function makeJob(name: string, data: Record<string, unknown> = {}) {
  return { name, data } as import('bullmq').Job;
}

function makePrismaMock() {
  return {
    $executeRaw: jest.fn(),
  };
}

describe('LifecycleSweeperProcessor', () => {
  let processor: LifecycleSweeperProcessor;
  let prisma: ReturnType<typeof makePrismaMock>;

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();

    prisma = makePrismaMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LifecycleSweeperProcessor,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    processor = module.get<LifecycleSweeperProcessor>(LifecycleSweeperProcessor);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('process("at-risk-sweep")', () => {
    it('calls $executeRaw with correct SQL filtering activated/converted with INTERVAL and returns result', async () => {
      prisma.$executeRaw.mockResolvedValue(5);

      const result = await processor.process(makeJob('at-risk-sweep'));

      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);

      // Inspect the tagged template literal args (TemplateStringsArray + interpolated values)
      const rawCallArgs = (prisma.$executeRaw.mock.calls[0] as unknown[]);
      // The first arg is the TemplateStringsArray; join its strings to check SQL structure
      const sqlStrings = (rawCallArgs[0] as TemplateStringsArray).join('');
      expect(sqlStrings).toMatch(/lifecycle_stage\s+IN\s+\('activated',\s*'converted'\)/);
      expect(sqlStrings).toMatch(/INTERVAL/);

      // The interpolated value (Prisma.raw fragment) should include the day count and 'days'
      const intervalFragment = rawCallArgs[1] as { sql: string };
      expect(intervalFragment.sql).toMatch(/3/);
      expect(intervalFragment.sql).toMatch(/days/);

      expect(result.affectedRows).toBe(5);
      expect(result.scannedAt).toBe(FIXED_NOW.toISOString());
    });

    it('returns scannedAt matching the mocked current time', async () => {
      prisma.$executeRaw.mockResolvedValue(0);

      const result = await processor.process(makeJob('at-risk-sweep'));

      expect(result.scannedAt).toBe(FIXED_NOW.toISOString());
    });
  });

  describe('process(unknown job name)', () => {
    it('logs warn and returns affectedRows=0 without calling $executeRaw', async () => {
      const result = await processor.process(makeJob('unknown-job'));

      expect(prisma.$executeRaw).not.toHaveBeenCalled();
      expect(result.affectedRows).toBe(0);
      expect(result.scannedAt).toBe(FIXED_NOW.toISOString());
    });
  });
});
