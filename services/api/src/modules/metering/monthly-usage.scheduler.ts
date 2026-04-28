/**
 * MonthlyUsageScheduler — registers a BullMQ repeatable job on module init.
 *
 * Mirrors the pattern in trigger-rules.scheduler.ts exactly:
 *   - @InjectQueue for the queue
 *   - onModuleInit registers the repeatable job with removeOnComplete/removeOnFail
 *   - Cron schedule read from parseEnv(process.env).METERING_NIGHTLY_CRON (default 0 3 * * *)
 */

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { parseEnv } from '@ai-revenue-manager/shared';
import { MONTHLY_USAGE_JOB_NAME } from './metering.constants.js';

@Injectable()
export class MonthlyUsageScheduler implements OnModuleInit {
  private readonly logger = new Logger(MonthlyUsageScheduler.name);
  private readonly cronSchedule: string;

  constructor(@InjectQueue(QueueName.MonthlyUsage) private readonly queue: Queue) {
    this.cronSchedule = parseEnv(process.env).METERING_NIGHTLY_CRON;
  }

  async onModuleInit(): Promise<void> {
    await this.queue.add(
      MONTHLY_USAGE_JOB_NAME,
      {},
      {
        repeat: { pattern: this.cronSchedule, tz: 'UTC' },
        jobId: MONTHLY_USAGE_JOB_NAME,
        removeOnComplete: 30,
        removeOnFail: 30,
      },
    );
    this.logger.log(
      { schedule: this.cronSchedule, tz: 'UTC' },
      'monthly-usage nightly job scheduled',
    );
  }
}
