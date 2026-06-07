/**
 * TemplatePregenerateProcessor — BullMQ worker for the Template-Pregenerate queue.
 *
 * Job payload:
 *   { projectId: string; brandProfileId: string; triggeredBy: 'first_activation' | 'manual_regen' }
 *
 * Retry policy: attempts=3, backoff=exponential(5000ms) — configured on job add, not here.
 * Concurrency: 1 (one template pre-gen per worker at a time to keep costs predictable).
 *
 * Enqueue authority: onboarding-starter-email is enqueued by BrandProfileService.capture()
 * (single authority). This processor no longer enqueues it — the old enqueue here was the
 * critical-path bottleneck (starters waited for template-pregen to finish before starting).
 */

import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { TemplateGeneratorService } from './template-generator.service.js';

export const TEMPLATE_PREGENERATE_JOB_NAME = 'template-pregenerate' as const;

export interface TemplatePregenerateJobPayload {
  projectId: string;
  brandProfileId: string;
  triggeredBy: 'first_activation' | 'manual_regen';
}

@Processor(QueueName.TemplatePregenerate, { concurrency: 1 })
export class TemplatePregenerateProcessor extends WorkerHost {
  private readonly logger = new Logger(TemplatePregenerateProcessor.name);

  constructor(private readonly templateGeneratorService: TemplateGeneratorService) {
    super();
  }

  async process(job: Job<TemplatePregenerateJobPayload>): Promise<void> {
    const { projectId, brandProfileId, triggeredBy } = job.data;

    this.logger.log({ projectId, brandProfileId, triggeredBy }, 'template-pregenerate job started');

    const result = await this.templateGeneratorService.preGenerateForProject(projectId);

    this.logger.log(
      { projectId, templateIds: result.templateIds },
      'template-pregenerate job completed',
    );
    // onboarding-starter-email is enqueued by BrandProfileService.capture() — not here.
  }
}
