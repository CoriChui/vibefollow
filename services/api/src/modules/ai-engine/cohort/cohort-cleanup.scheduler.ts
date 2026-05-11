/**
 * CohortCleanupScheduler — registers the nightly cohort_drafts cleanup job
 * via BullMQ repeat-pattern. Fires once at 03:00 UTC.
 */

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QueueName } from '../../../queues/queue-names.js';
import { COHORT_CLEANUP_JOB_NAME } from './cohort-cleanup.processor.js';

const NIGHTLY_CRON = '0 3 * * *';

@Injectable()
export class CohortCleanupScheduler implements OnModuleInit {
  private readonly logger = new Logger(CohortCleanupScheduler.name);

  constructor(@InjectQueue(QueueName.CohortCleanup) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    await this.queue.add(
      COHORT_CLEANUP_JOB_NAME,
      {},
      {
        repeat: { pattern: NIGHTLY_CRON, tz: 'UTC' },
        jobId: COHORT_CLEANUP_JOB_NAME,
        removeOnComplete: 30,
        removeOnFail: 30,
      },
    );
    this.logger.log({ schedule: NIGHTLY_CRON, tz: 'UTC' }, 'cohort-cleanup nightly job scheduled');
  }
}
