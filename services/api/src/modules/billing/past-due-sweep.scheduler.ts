import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';

export const PAST_DUE_SWEEP_JOB_NAME = 'past-due-sweep-daily';

/**
 * Daily-at-10:00-UTC cron. Runs an hour after the usage-threshold cron so
 * the two billing scans don't pile onto the same queue minute.
 *
 * Drops founders whose subscription has been past_due for 7+ days to the
 * trial plan, so we stop nurturing for non-paying customers without waiting
 * the ~3 weeks for Stripe smart-retry to exhaust into customer.subscription.deleted.
 */
@Injectable()
export class PastDueSweepScheduler implements OnModuleInit {
  private readonly logger = new Logger(PastDueSweepScheduler.name);
  private readonly cronSchedule = '0 10 * * *';

  constructor(@InjectQueue(QueueName.PastDueSweep) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    await this.queue.add(
      PAST_DUE_SWEEP_JOB_NAME,
      {},
      {
        repeat: { pattern: this.cronSchedule, tz: 'UTC' },
        jobId: PAST_DUE_SWEEP_JOB_NAME,
        removeOnComplete: 30,
        removeOnFail: 30,
      },
    );
    this.logger.log(
      { schedule: this.cronSchedule, tz: 'UTC' },
      'past-due-sweep daily job scheduled',
    );
  }
}
