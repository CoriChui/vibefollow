/**
 * AudienceRecountScheduler
 *
 * Registers a repeatable BullMQ job that fires every 15 minutes (UTC).
 * Pattern mirrors TriggerRulesScheduler from the trigger-engine module.
 */

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { AUDIENCE_RECOUNT_JOB_NAME } from './audience-recount.processor.js';

const RECOUNT_CRON = '*/15 * * * *';

@Injectable()
export class AudienceRecountScheduler implements OnModuleInit {
  private readonly logger = new Logger(AudienceRecountScheduler.name);

  constructor(@InjectQueue(QueueName.AudienceRecount) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    await this.queue.add(
      AUDIENCE_RECOUNT_JOB_NAME,
      {},
      {
        repeat: { pattern: RECOUNT_CRON, tz: 'UTC' },
        jobId: AUDIENCE_RECOUNT_JOB_NAME,
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );
    this.logger.log({ schedule: RECOUNT_CRON, tz: 'UTC' }, 'audience-recount job scheduled');
  }
}
