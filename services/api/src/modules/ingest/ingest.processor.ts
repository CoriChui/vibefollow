import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { QueueName } from '../../queues/queue-names.js';
import { IngestService } from './ingest.service.js';
import type { TrackedUserUpsertDto, EventCreateDto } from '@ai-revenue-manager/shared';

/**
 * Far-future watermark date used when callers opt into trigger
 * suppression. The exact value doesn't matter as long as it's well
 * beyond the cron's planning horizon — trigger rules just check
 * `suppressTriggersUntil IS NOT NULL`. Year 9999 keeps it visible in
 * logs without parsing as anything else.
 */
function farFutureSuppression(): Date {
  return new Date('9999-12-31T00:00:00.000Z');
}

type UserUpsertJob = {
  projectId: string;
  dto: TrackedUserUpsertDto;
  /** When true, the new user gets `suppressTriggersUntil` set to a
   *  far-future date so trigger rules don't fire. Live API ingest
   *  leaves this false. */
  suppressTriggers?: boolean;
};
type EventCreateJob = {
  projectId: string;
  ip: string | null;
  dto: EventCreateDto;
  occurredAtIso: string;
  /** When true, the event suppresses trigger fires for the user. Sets
   *  the watermark on user create AND skips the watermark-dissolution
   *  step. Mirrors CSV import's `fromImport: true` semantic. */
  suppressTriggers?: boolean;
};

@Processor(QueueName.Ingest, { concurrency: 10 })
export class IngestProcessor extends WorkerHost {
  private readonly logger = new Logger(IngestProcessor.name);

  constructor(private readonly ingest: IngestService) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'user.upsert') {
      const { projectId, dto, suppressTriggers } = job.data as UserUpsertJob;
      const opts = suppressTriggers ? { suppressTriggersUntil: farFutureSuppression() } : {};
      await this.ingest.applyUserUpsert(projectId, dto, opts);
      return;
    }
    if (job.name === 'event.create') {
      const { projectId, ip, dto, occurredAtIso, suppressTriggers } = job.data as EventCreateJob;
      await this.ingest.applyEventCreate(projectId, ip, dto, occurredAtIso, {
        suppressTriggers: suppressTriggers ?? false,
      });
      return;
    }
    this.logger.warn({ jobName: job.name }, 'Unknown job type — discarding');
  }
}
