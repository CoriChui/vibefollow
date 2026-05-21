import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';

export const INSIGHTS_NARRATION_TICK = 'insights-narration-tick';

/**
 * InsightsNarrationScheduler — registers a BullMQ repeatable job
 * that fires every hour (cron: '0 * * * *', tz: UTC). On each tick
 * the processor scans active projects and refreshes their
 * AI-narrated insights via `InsightsNarrationService.refreshForProject`.
 *
 * BullMQ deduplicates repeatable jobs by jobId; calling onModuleInit
 * multiple times (hot reload) is safe — the same stable jobId
 * `insights-narration-tick` is used every time.
 */
@Injectable()
export class InsightsNarrationScheduler implements OnModuleInit {
  private readonly logger = new Logger(InsightsNarrationScheduler.name);

  constructor(@InjectQueue(QueueName.InsightsNarration) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    await this.queue.add(
      INSIGHTS_NARRATION_TICK,
      {},
      {
        repeat: { pattern: '0 * * * *', tz: 'UTC' },
        jobId: INSIGHTS_NARRATION_TICK,
        removeOnComplete: 24,
        removeOnFail: 24,
      },
    );
    this.logger.log(
      { schedule: '0 * * * *', tz: 'UTC' },
      'insights-narration hourly job scheduled',
    );
  }
}
