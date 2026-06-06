/**
 * TemplatePregenerateProcessor — BullMQ worker for the Template-Pregenerate queue.
 *
 * Job payload:
 *   { projectId: string; brandProfileId: string; triggeredBy: 'first_activation' | 'manual_regen' }
 *
 * Retry policy: attempts=3, backoff=exponential(5000ms) — configured on job add, not here.
 * Concurrency: 1 (one template pre-gen per worker at a time to keep costs predictable).
 */

import { Logger } from '@nestjs/common';
import { Processor, WorkerHost, InjectQueue } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { TemplateGeneratorService } from './template-generator.service.js';
import { STARTER_EMAIL_JOB_NAME } from '../onboarding-starter/starter-email.processor.js';

export const TEMPLATE_PREGENERATE_JOB_NAME = 'template-pregenerate' as const;

export interface TemplatePregenerateJobPayload {
  projectId: string;
  brandProfileId: string;
  triggeredBy: 'first_activation' | 'manual_regen';
}

@Processor(QueueName.TemplatePregenerate, { concurrency: 1 })
export class TemplatePregenerateProcessor extends WorkerHost {
  private readonly logger = new Logger(TemplatePregenerateProcessor.name);

  constructor(
    private readonly templateGeneratorService: TemplateGeneratorService,
    @InjectQueue(QueueName.OnboardingStarterEmail) private readonly starterQueue: Queue,
  ) {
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

    // Enqueue starter-email generation ONLY on first activation. A manual
    // template regen (triggeredBy='manual_regen') must NOT re-trigger starter
    // generation — generateAll is idempotent today, but gating here keeps the
    // enqueue intentional and mirrors brand-capture's first-activation gate.
    if (triggeredBy === 'first_activation') {
      await this.starterQueue.add(
        STARTER_EMAIL_JOB_NAME,
        { projectId },
        {
          attempts: 2,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: true,
          removeOnFail: 50,
        },
      );
      this.logger.log({ projectId }, 'onboarding-starter-email enqueued');
    }
  }
}
