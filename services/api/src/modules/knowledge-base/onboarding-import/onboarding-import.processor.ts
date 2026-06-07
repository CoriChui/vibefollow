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
    const { projectId, homepageUrl } = job.data as OnboardingImportJob;
    // Note: founderId is still in the job payload (kept for backward-compat with
    // in-flight jobs at deploy time) but is no longer consumed here — brand capture
    // is now enqueued at startImport() time, not by the processor.
    await this.setStatus(projectId, 'running', null);
    try {
      // Critical path: fetch → extraction ∥ crawl → persist ProductFacts.
      // Failure here sets status=failed (existing behavior).
      const payload = await this.service.importCriticalPath(projectId, homepageUrl);

      // Set ready BEFORE seeding — the reveal's poll can now surface product
      // facts to the founder while KB seeding continues in the background.
      await this.setStatus(projectId, 'ready', null);
      this.logger.log({ projectId }, 'onboarding import critical path complete — status ready');

      // Background seeding: KB sources + founder profile synthesis.
      // Failure here is logged but does NOT flip the status — the site was already
      // read (facts persisted), so the import is considered complete regardless.
      try {
        await this.service.seedKnowledge(projectId, payload);
        this.logger.log({ projectId }, 'onboarding knowledge seeding complete');
      } catch (seedErr) {
        this.logger.warn(
          { projectId, err: String(seedErr) },
          'knowledge seeding failed after ready — status unchanged',
        );
      }
    } catch (err) {
      // Critical-path failure: surface to the founder via the reveal.
      // Never rethrow — the reveal surfaces the message and a resubmit
      // from step 1 re-enqueues over this row.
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
