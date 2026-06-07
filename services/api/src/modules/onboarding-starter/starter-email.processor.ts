import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { StarterEmailService } from './starter-email.service.js';
import { STARTER_EMAIL_JOB_NAME } from './onboarding-starter.constants.js';

export { STARTER_EMAIL_JOB_NAME };

type StarterJob = { projectId: string };

@Processor(QueueName.OnboardingStarterEmail, { concurrency: 4 })
export class StarterEmailProcessor extends WorkerHost {
  private readonly logger = new Logger(StarterEmailProcessor.name);

  constructor(private readonly service: StarterEmailService) {
    super();
  }

  async process(job: Job): Promise<void> {
    const { projectId } = job.data as StarterJob;
    await this.service.generateAll(projectId);
    this.logger.log({ projectId }, 'starter emails generated');
  }
}
