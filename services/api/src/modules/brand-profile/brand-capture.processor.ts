/**
 * BrandCaptureProcessor — BullMQ worker for the Brand-Capture queue.
 *
 * Job payload:
 *   { projectId: string; url: string; triggeredBy: 'auto' | 'manual' | 'chat'; founderId: string }
 *
 * This processor is used by task 3's backfill and future auto-capture hooks.
 * Task 2's synchronous recapture endpoint calls BrandProfileService.capture() directly.
 */

import { Inject, Logger } from '@nestjs/common';
import { Processor, WorkerHost, InjectQueue } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { BrandProfileService } from './brand-profile.service.js';

export const BRAND_CAPTURE_JOB_NAME = 'brand-capture';

export interface BrandCaptureJobPayload {
  projectId: string;
  url: string;
  triggeredBy: 'auto' | 'manual' | 'chat';
  founderId: string;
}

@Processor(QueueName.BrandCapture, { concurrency: 2 })
export class BrandCaptureProcessor extends WorkerHost {
  private readonly logger = new Logger(BrandCaptureProcessor.name);

  constructor(
    @Inject(BrandProfileService) private readonly brandProfileService: BrandProfileService,
    @InjectQueue(QueueName.TemplatePregenerate) private readonly pregenerateQueue: Queue,
  ) {
    super();
  }

  async process(job: Job<BrandCaptureJobPayload>): Promise<void> {
    const { projectId, url, triggeredBy, founderId } = job.data;

    this.logger.log({ projectId, url, triggeredBy }, 'brand-capture job started');

    const brandProfile = await this.brandProfileService.capture(projectId, url, {
      triggeredBy,
      founderId,
    });

    this.logger.log({ projectId }, 'brand-capture job completed');

    // Enqueue Template-Pregenerate ONLY on first activation (capturedVersion === 1).
    // Re-captures do not trigger template regeneration unless explicitly requested via
    // the POST /api/projects/:projectId/templates/regenerate endpoint.
    if (brandProfile.capturedVersion === 1) {
      await this.pregenerateQueue.add(
        'template-pregenerate',
        {
          projectId,
          brandProfileId: brandProfile.id,
          triggeredBy: 'first_activation',
        },
        {
          attempts: 3,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: 100,
          removeOnFail: 100,
        },
      );
      this.logger.log(
        { projectId, brandProfileId: brandProfile.id },
        'template-pregenerate enqueued',
      );
    }
  }
}
