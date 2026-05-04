/**
 * SequenceTickScheduler
 *
 * Registers the every-5-minutes repeatable BullMQ job for the SequenceTick queue.
 * Cron pattern: 'x/5 x x x x' (every 5 minutes UTC).
 */

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { SEQUENCE_TICK_JOB_NAME } from './sequence-tick.processor.js';

const SEQUENCE_TICK_CRON = '*/5 * * * *';

@Injectable()
export class SequenceTickScheduler implements OnModuleInit {
  private readonly logger = new Logger(SequenceTickScheduler.name);

  constructor(@InjectQueue(QueueName.SequenceTick) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    await this.queue.add(
      SEQUENCE_TICK_JOB_NAME,
      {},
      {
        repeat: { pattern: SEQUENCE_TICK_CRON, tz: 'UTC' },
        jobId: SEQUENCE_TICK_JOB_NAME,
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );
    this.logger.log({ schedule: SEQUENCE_TICK_CRON, tz: 'UTC' }, 'sequence-tick job scheduled');
  }
}
