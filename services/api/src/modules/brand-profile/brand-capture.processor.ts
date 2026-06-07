/**
 * BrandCaptureProcessor — BullMQ worker for the Brand-Capture queue.
 *
 * Job payload:
 *   { projectId: string; url: string; triggeredBy: 'auto' | 'manual' | 'chat'; founderId: string }
 *
 * This processor is used by task 3's backfill and future auto-capture hooks.
 * Task 2's synchronous recapture endpoint calls BrandProfileService.capture() directly.
 *
 * Enqueue authority: BrandProfileService.capture() is the single enqueue site for both
 * template-pregenerate and onboarding-starter-email. This processor does NOT enqueue
 * either — doing so was a duplicate site that caused double-pregen jobs in prod logs.
 */

import { Inject, Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { BrandProfileService } from './brand-profile.service.js';
import { BRAND_CAPTURE_JOB_NAME, type BrandCaptureJobPayload } from './brand-capture.types.js';

export { BRAND_CAPTURE_JOB_NAME, type BrandCaptureJobPayload };

@Processor(QueueName.BrandCapture, { concurrency: 2 })
export class BrandCaptureProcessor extends WorkerHost {
  private readonly logger = new Logger(BrandCaptureProcessor.name);

  constructor(
    @Inject(BrandProfileService) private readonly brandProfileService: BrandProfileService,
  ) {
    super();
  }

  async process(job: Job<BrandCaptureJobPayload>): Promise<void> {
    const { projectId, url, triggeredBy, founderId } = job.data;

    this.logger.log({ projectId, url, triggeredBy }, 'brand-capture job started');

    await this.brandProfileService.capture(projectId, url, {
      triggeredBy,
      founderId,
    });

    this.logger.log({ projectId }, 'brand-capture job completed');
    // template-pregenerate and onboarding-starter-email are enqueued by
    // BrandProfileService.capture() — no enqueue here (single authority).
  }
}
