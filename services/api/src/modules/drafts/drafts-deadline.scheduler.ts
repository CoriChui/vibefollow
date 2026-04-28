import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { DRAFTS_DEADLINE_JOB_NAME } from './drafts-deadline.constants.js';

/**
 * DraftsDeadlineScheduler — registers a BullMQ repeatable job that fires
 * every minute (cron: '* * * * *', tz: UTC). On each tick the processor
 * checks for pending drafts whose deadline_at has passed and either sends
 * them (autopilot ON) or expires them (autopilot OFF).
 *
 * BullMQ deduplicates repeatable jobs by jobId, so calling onModuleInit
 * multiple times (e.g. during hot-reload) is safe — the same stable jobId
 * 'drafts-deadline-tick' is used every time.
 */
@Injectable()
export class DraftsDeadlineScheduler implements OnModuleInit {
  private readonly logger = new Logger(DraftsDeadlineScheduler.name);

  constructor(@InjectQueue(QueueName.DraftsDeadline) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    await this.queue.add(
      DRAFTS_DEADLINE_JOB_NAME,
      {},
      {
        repeat: { pattern: '* * * * *', tz: 'UTC' },
        jobId: DRAFTS_DEADLINE_JOB_NAME,
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );
    this.logger.log(
      { schedule: '* * * * *', tz: 'UTC' },
      'drafts-deadline per-minute job scheduled',
    );
  }
}
