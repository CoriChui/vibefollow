import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';

export const USAGE_THRESHOLD_JOB_NAME = 'usage-threshold-daily';

/**
 * Daily-at-09:00-UTC cron that wakes the UsageThresholdProcessor.
 * 09:00 UTC ≈ 05:00 EDT — slightly before US business hours so founders
 * see the alert at the start of their workday, not at 3am.
 */
@Injectable()
export class UsageThresholdScheduler implements OnModuleInit {
  private readonly logger = new Logger(UsageThresholdScheduler.name);
  private readonly cronSchedule = '0 9 * * *';

  constructor(@InjectQueue(QueueName.UsageThreshold) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    await this.queue.add(
      USAGE_THRESHOLD_JOB_NAME,
      {},
      {
        repeat: { pattern: this.cronSchedule, tz: 'UTC' },
        jobId: USAGE_THRESHOLD_JOB_NAME,
        removeOnComplete: 30,
        removeOnFail: 30,
      },
    );
    this.logger.log(
      { schedule: this.cronSchedule, tz: 'UTC' },
      'usage-threshold daily job scheduled',
    );
  }
}
