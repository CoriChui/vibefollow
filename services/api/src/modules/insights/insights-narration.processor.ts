/**
 * InsightsNarrationProcessor — BullMQ processor for the
 * insights-narration queue.
 *
 * Fires hourly (registered by InsightsNarrationScheduler). On each
 * tick:
 *   1. Fetch all projects that have either had an event ingested or
 *      have any drafts/replies/audiences (i.e. are "live"). Sleeping
 *      projects are skipped so we don't burn LLM tokens on accounts
 *      that have no data to narrate.
 *   2. For each project, call InsightsNarrationService.refreshForProject.
 *   3. Errors on one project DO NOT block the rest of the batch —
 *      the failed project's prior batch stays in place until next
 *      tick.
 *
 * Cost: each call is ~8K input + 1.5K output Haiku tokens — roughly
 * $0.0015/account/hour. 100 projects/hour ≈ $0.15/hour ≈ $100/month
 * at full saturation, far cheaper than any other AI feature we run.
 */

import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { PrismaService } from '../../database/prisma.service.js';
import { InsightsNarrationService } from './insights-narration.service.js';
import { INSIGHTS_NARRATION_TICK } from './insights-narration.scheduler.js';

@Processor(QueueName.InsightsNarration, { concurrency: 1 })
export class InsightsNarrationProcessor extends WorkerHost {
  private readonly logger = new Logger(InsightsNarrationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly narration: InsightsNarrationService,
  ) {
    super();
  }

  async process(job: Job): Promise<{ refreshed: number; failed: number }> {
    if (job.name !== INSIGHTS_NARRATION_TICK) {
      this.logger.warn({ jobName: job.name }, 'skipping unknown job');
      return { refreshed: 0, failed: 0 };
    }

    // "Live" projects: active status AND have crossed the
    // first-event boundary OR have at least one draft/reply already.
    // Filters out brand-new empty accounts so we don't burn Haiku
    // tokens narrating an empty snapshot.
    const projects = await this.prisma.project.findMany({
      where: {
        status: 'active',
        OR: [
          { firstEventReceivedAt: { not: null } },
          { drafts: { some: {} } },
          { replies: { some: {} } },
        ],
      },
      select: { id: true },
    });

    let refreshed = 0;
    let failed = 0;
    for (const project of projects) {
      try {
        await this.narration.refreshForProject(project.id);
        refreshed += 1;
      } catch (err) {
        failed += 1;
        this.logger.warn(
          { projectId: project.id, error: String(err) },
          'insights narration refresh failed; prior batch kept',
        );
      }
    }

    this.logger.log(
      { scanned: projects.length, refreshed, failed },
      'insights narration tick complete',
    );
    return { refreshed, failed };
  }
}
