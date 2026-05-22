import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { QueueName } from '../../queues/queue-names.js';
import { IngestService } from './ingest.service.js';
import type { TrackedUserUpsertDto, EventCreateDto } from '@ai-revenue-manager/shared';

type UserUpsertJob = { projectId: string; dto: TrackedUserUpsertDto };
type EventCreateJob = {
  projectId: string;
  ip: string | null;
  dto: EventCreateDto;
  occurredAtIso: string;
};

@Processor(QueueName.Ingest, { concurrency: 10 })
export class IngestProcessor extends WorkerHost {
  private readonly logger = new Logger(IngestProcessor.name);

  constructor(private readonly ingest: IngestService) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'user.upsert') {
      const { projectId, dto } = job.data as UserUpsertJob;
      await this.ingest.applyUserUpsert(projectId, dto);
      return;
    }
    if (job.name === 'event.create') {
      const { projectId, ip, dto, occurredAtIso } = job.data as EventCreateJob;
      await this.ingest.applyEventCreate(projectId, ip, dto, occurredAtIso);
      return;
    }
    this.logger.warn({ jobName: job.name }, 'Unknown job type — discarding');
  }
}
