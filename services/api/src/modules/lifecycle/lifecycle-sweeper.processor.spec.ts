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
      providers: [LifecycleSweeperProcessor, { provide: PrismaService, useValue: prisma }],
    }).compile();

    processor = module.get<LifecycleSweeperProcessor>(LifecycleSweeperProcessor);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('process("at-risk-sweep")', () => {
    it('runs all three sweeps (at-risk + churn + engagement decay) and returns counts', async () => {
      // Three $executeRaw calls now: at-risk first, churn second, engagement-decay third.
      prisma.$executeRaw.mockResolvedValueOnce(5).mockResolvedValueOnce(2).mockResolvedValueOnce(7);

      const result = await processor.process(makeJob('at-risk-sweep'));

      expect(prisma.$executeRaw).toHaveBeenCalledTimes(3);

      // First call — at-risk promotion.
      const atRiskArgs = prisma.$executeRaw.mock.calls[0] as unknown[];
      const atRiskSql = (atRiskArgs[0] as TemplateStringsArray).join('');
      expect(atRiskSql).toMatch(/lifecycle_stage\s+IN\s+\('activated',\s*'converted'\)/);
      expect(atRiskSql).toMatch(/INTERVAL/);
      const atRiskInterval = atRiskArgs[1] as { sql: string };
      expect(atRiskInterval.sql).toMatch(/3/);
      expect(atRiskInterval.sql).toMatch(/days/);

      // Second call — cancelled -> churned promotion.
      const churnArgs = prisma.$executeRaw.mock.calls[1] as unknown[];
      const churnSql = (churnArgs[0] as TemplateStringsArray).join('');
      expect(churnSql).toMatch(/SET lifecycle_stage = 'churned'/);
      expect(churnSql).toMatch(/lifecycle_stage = 'cancelled'/);
      expect(churnSql).toMatch(/subscription_cancelled/);
      const churnInterval = churnArgs[1] as { sql: string };
      expect(churnInterval.sql).toMatch(/30/);
      expect(churnInterval.sql).toMatch(/days/);

      // Third call — engagement-score decay for users idle past the 30d window.
      const decayArgs = prisma.$executeRaw.mock.calls[2] as unknown[];
      const decaySql = (decayArgs[0] as TemplateStringsArray).join('');
      expect(decaySql).toMatch(/SET engagement_score = 0/);
      expect(decaySql).toMatch(/engagement_score > 0/);
      expect(decaySql).toMatch(/last_event_at IS NULL/);
      const decayInterval = decayArgs[1] as { sql: string };
      expect(decayInterval.sql).toMatch(/30/);
      expect(decayInterval.sql).toMatch(/days/);

      expect(result.atRiskAffected).toBe(5);
      expect(result.churnedAffected).toBe(2);
      expect(result.engagementDecayed).toBe(7);
      expect(result.scannedAt).toBe(FIXED_NOW.toISOString());
    });

    it('returns scannedAt matching the mocked current time', async () => {
      prisma.$executeRaw.mockResolvedValue(0);

      const result = await processor.process(makeJob('at-risk-sweep'));

      expect(result.scannedAt).toBe(FIXED_NOW.toISOString());
    });
  });

  describe('process(unknown job name)', () => {
    it('logs warn and returns zero counts without calling $executeRaw', async () => {
      const result = await processor.process(makeJob('unknown-job'));

      expect(prisma.$executeRaw).not.toHaveBeenCalled();
      expect(result.atRiskAffected).toBe(0);
      expect(result.churnedAffected).toBe(0);
      expect(result.engagementDecayed).toBe(0);
      expect(result.scannedAt).toBe(FIXED_NOW.toISOString());
    });
  });
});
