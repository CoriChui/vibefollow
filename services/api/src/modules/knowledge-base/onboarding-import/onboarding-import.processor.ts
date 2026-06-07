import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { QueueName } from '../../../queues/queue-names.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { OnboardingImportService } from './onboarding-import.service.js';
import type { OnboardingImportJob } from './onboarding-import.constants.js';

@Processor(QueueName.OnboardingImport, { concurrency: 2 })
export class OnboardingImportProcessor extends WorkerHost {
  private readonly logger = new Logger(OnboardingImportProcessor.name);

  constructor(
    private readonly service: OnboardingImportService,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    const { projectId, homepageUrl, founderId } = job.data as OnboardingImportJob;
    await this.setStatus(projectId, 'running', null);
    try {
      await this.service.autoImport(projectId, homepageUrl, founderId);
      await this.setStatus(projectId, 'ready', null);
      this.logger.log({ projectId }, 'onboarding import completed');
    } catch (err) {
      // Founder-readable failure; never rethrow — the reveal surfaces the
      // message and a resubmit from step 1 re-enqueues over this row.
      const message = err instanceof Error ? err.message : String(err);
      await this.setStatus(projectId, 'failed', message);
      this.logger.warn({ projectId, err: message }, 'onboarding import failed');
    }
  }

  /** Status writes must never throw the job into a retry loop. */
  private async setStatus(
    projectId: string,
    status: 'running' | 'ready' | 'failed',
    errorMessage: string | null,
  ): Promise<void> {
    try {
      await this.prisma.onboardingImport.update({
        where: { projectId },
        data: { status, errorMessage },
      });
    } catch (err) {
      this.logger.error(
        { projectId, status, err: String(err) },
        'failed to write onboarding import status',
      );
    }
  }
}
