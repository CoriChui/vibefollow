/**
 * MonthlyUsageProcessor — BullMQ Worker for the monthly-usage queue.
 *
 * On each nightly tick:
 *   1. Fetches all active projects (status='active').
 *   2. Calls MonthlyUsageService.recomputeForProject(projectId) for each.
 *   3. Returns a summary of projects processed and any failures.
 *
 * Errors on individual projects are logged and skipped — one bad project
 * should not abort the entire nightly run.
 */

import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { PrismaService } from '../../database/prisma.service.js';
import { MonthlyUsageService } from './monthly-usage.service.js';
import { MONTHLY_USAGE_JOB_NAME } from './metering.constants.js';

@Processor(QueueName.MonthlyUsage, { concurrency: 1 })
export class MonthlyUsageProcessor extends WorkerHost {
  private readonly logger = new Logger(MonthlyUsageProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly monthlyUsageService: MonthlyUsageService,
  ) {
    super();
  }

  async process(job: Job): Promise<{ projectsProcessed: number; failures: number }> {
    if (job.name !== MONTHLY_USAGE_JOB_NAME) {
      this.logger.warn({ jobName: job.name }, 'Unknown job type — discarding');
      return { projectsProcessed: 0, failures: 0 };
    }

    const projects = await this.prisma.project.findMany({
      where: { status: 'active' },
      select: { id: true },
    });

    this.logger.log({ count: projects.length }, 'monthly-usage nightly tick — projects to process');

    let failures = 0;

    for (const { id: projectId } of projects) {
      try {
        await this.monthlyUsageService.recomputeForProject(projectId);
      } catch (err) {
        failures++;
        this.logger.error(
          { projectId, err },
          'monthly-usage recompute failed for project — continuing',
        );
      }
    }

    this.logger.log(
      { projectsProcessed: projects.length, failures },
      'monthly-usage nightly tick completed',
    );

    return { projectsProcessed: projects.length, failures };
  }
}
