/**
 * LifecycleScheduler unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { LifecycleScheduler } from './lifecycle.scheduler.js';
import { QueueName } from '../../queues/queue-names.js';
import { AT_RISK_CRON_SCHEDULE } from './lifecycle.constants.js';

function makeQueueMock() {
  return {
    add: jest.fn().mockResolvedValue({}),
  };
}

describe('LifecycleScheduler', () => {
  let scheduler: LifecycleScheduler;
  let queue: ReturnType<typeof makeQueueMock>;

  beforeEach(async () => {
    jest.clearAllMocks();

    queue = makeQueueMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LifecycleScheduler,
        { provide: getQueueToken(QueueName.Lifecycle), useValue: queue },
      ],
    }).compile();

    scheduler = module.get<LifecycleScheduler>(LifecycleScheduler);
  });

  describe('onModuleInit', () => {
    it('calls queue.add with correct at-risk-sweep job config', async () => {
      await scheduler.onModuleInit();

      expect(queue.add).toHaveBeenCalledTimes(1);
      const [jobName, jobData, jobOpts] = queue.add.mock.calls[0] as [
        string,
        Record<string, unknown>,
        Record<string, unknown>,
      ];
      expect(jobName).toBe('at-risk-sweep');
      expect(jobData).toEqual({});
      expect(jobOpts).toMatchObject({
        repeat: { pattern: AT_RISK_CRON_SCHEDULE, tz: 'UTC' },
        jobId: 'at-risk-sweep',
        removeOnComplete: 100,
        removeOnFail: 100,
      });
      // Confirm the schedule constant is correct
      expect((jobOpts.repeat as { pattern: string }).pattern).toBe('0 3 * * *');
    });

    it('calling onModuleInit twice results in queue.add being called twice with same stable jobId', async () => {
      await scheduler.onModuleInit();
      await scheduler.onModuleInit();

      expect(queue.add).toHaveBeenCalledTimes(2);
      // Both calls must use the same stable jobId — BullMQ handles deduplication at the queue level
      const firstCall = queue.add.mock.calls[0] as [string, unknown, { jobId: string }];
      const secondCall = queue.add.mock.calls[1] as [string, unknown, { jobId: string }];
      expect(firstCall[2].jobId).toBe('at-risk-sweep');
      expect(secondCall[2].jobId).toBe('at-risk-sweep');
    });
  });
});
