/**
 * AudienceRecountProcessor — BullMQ worker for the AudienceRecount queue.
 *
 * Picks up to 200 audiences whose cachedAt is NULL or older than 15 minutes,
 * ordered by cachedAt NULLS FIRST (stalest first).
 * Calls AudiencesService.recompute() per row; errors on individual rows are
 * logged and skipped — the batch continues.
 *
 * Concurrency: 1 (one recount batch at a time).
 * Schedule: every 15 min UTC (registered by AudienceRecountScheduler).
 */

import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { DateTime } from 'luxon';
import { QueueName } from '../../queues/queue-names.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AudiencesService } from './audiences.service.js';

export const AUDIENCE_RECOUNT_JOB_NAME = 'audience-recount' as const;

const STALE_MINUTES = 15;
const BATCH_LIMIT = 200;

export interface AudienceRecountJobResult {
  recountedCount: number;
}

@Processor(QueueName.AudienceRecount, { concurrency: 1 })
export class AudienceRecountProcessor extends WorkerHost {
  private readonly logger = new Logger(AudienceRecountProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audiences: AudiencesService,
  ) {
    super();
  }

  async process(_job: Job): Promise<AudienceRecountJobResult> {
    const threshold = DateTime.utc().minus({ minutes: STALE_MINUTES }).toJSDate();

    const stale = await this.prisma.audience.findMany({
      where: {
        OR: [{ cachedAt: null }, { cachedAt: { lt: threshold } }],
      },
      orderBy: { cachedAt: { sort: 'asc', nulls: 'first' } },
      take: BATCH_LIMIT,
    });

    this.logger.log({ staleCount: stale.length }, 'audience-recount batch started');

    let recountedCount = 0;
    for (const a of stale) {
      try {
        await this.audiences.recompute(a.id);
        recountedCount++;
      } catch (err) {
        this.logger.warn({ audienceId: a.id, err: String(err) }, 'recount failed for audience');
      }
    }

    this.logger.log({ recountedCount, total: stale.length }, 'audience-recount batch completed');

    return { recountedCount };
  }
}
