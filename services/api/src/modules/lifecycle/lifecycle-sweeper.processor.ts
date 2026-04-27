import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { DateTime } from 'luxon';
import { Prisma } from '@prisma/client';
import { QueueName } from '../../queues/queue-names.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AT_RISK_INACTIVE_DAYS } from './lifecycle.constants.js';

@Processor(QueueName.Lifecycle, { concurrency: 1 })
export class LifecycleSweeperProcessor extends WorkerHost {
  private readonly logger = new Logger(LifecycleSweeperProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async process(job: Job): Promise<{ affectedRows: number; scannedAt: string }> {
    if (job.name !== 'at-risk-sweep') {
      this.logger.warn({ jobName: job.name }, 'Unknown job type — discarding');
      return { affectedRows: 0, scannedAt: DateTime.utc().toISO()! };
    }

    const scannedAt = DateTime.utc().toISO()!;

    // Single SQL UPDATE — no N+1. Skips terminal states (only activated/converted promoted to at_risk).
    // INTERVAL cannot be parameterized as a regular value in Prisma raw SQL; use Prisma.raw for the constant.
    const affectedRows = await this.prisma.$executeRaw`
      UPDATE tracked_users
        SET lifecycle_stage = 'at_risk', updated_at = now()
      WHERE lifecycle_stage IN ('activated', 'converted')
        AND last_event_at IS NOT NULL
        AND last_event_at < now() - INTERVAL ${Prisma.raw(`'${AT_RISK_INACTIVE_DAYS} days'`)}
    `;

    this.logger.log({ affectedRows, scannedAt }, 'at-risk sweep complete');
    return { affectedRows, scannedAt };
  }
}
