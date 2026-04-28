/**
 * TriggerRulesScheduler unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { TriggerRulesScheduler } from './trigger-rules.scheduler.js';
import { QueueName } from '../../../queues/queue-names.js';
import { TRIGGER_RULES_JOB_NAME } from './trigger-engine.constants.js';

// Mock parseEnv to avoid requiring real env vars in unit tests.
jest.mock('@ai-revenue-manager/shared', () => ({
  parseEnv: jest.fn().mockReturnValue({ AI_ENGINE_HOURLY_CRON: '0 * * * *' }),
}));

function makeQueueMock() {
  return {
    add: jest.fn().mockResolvedValue({}),
  };
}

describe('TriggerRulesScheduler', () => {
  let scheduler: TriggerRulesScheduler;
  let queue: ReturnType<typeof makeQueueMock>;

  beforeEach(async () => {
    jest.clearAllMocks();

    queue = makeQueueMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TriggerRulesScheduler,
        { provide: getQueueToken(QueueName.TriggerRules), useValue: queue },
      ],
    }).compile();

    scheduler = module.get<TriggerRulesScheduler>(TriggerRulesScheduler);
  });

  describe('onModuleInit', () => {
    it('calls queue.add once with the repeatable trigger-rules-hourly job config', async () => {
      await scheduler.onModuleInit();

      expect(queue.add).toHaveBeenCalledTimes(1);
      const [jobName, jobData, jobOpts] = queue.add.mock.calls[0] as [
        string,
        Record<string, unknown>,
        Record<string, unknown>,
      ];
      expect(jobName).toBe(TRIGGER_RULES_JOB_NAME);
      expect(jobData).toEqual({});
      expect(jobOpts).toMatchObject({
        repeat: { pattern: '0 * * * *', tz: 'UTC' },
        jobId: TRIGGER_RULES_JOB_NAME,
        removeOnComplete: 100,
        removeOnFail: 100,
      });
    });

    it('calling onModuleInit twice uses the same stable jobId both times (BullMQ deduplication)', async () => {
      await scheduler.onModuleInit();
      await scheduler.onModuleInit();

      expect(queue.add).toHaveBeenCalledTimes(2);
      const firstCall = queue.add.mock.calls[0] as [string, unknown, { jobId: string }];
      const secondCall = queue.add.mock.calls[1] as [string, unknown, { jobId: string }];
      expect(firstCall[2].jobId).toBe(TRIGGER_RULES_JOB_NAME);
      expect(secondCall[2].jobId).toBe(TRIGGER_RULES_JOB_NAME);
      // Both calls must use the same stable jobId — BullMQ handles deduplication at the queue level.
      expect(firstCall[2].jobId).toBe(secondCall[2].jobId);
    });
  });
});
