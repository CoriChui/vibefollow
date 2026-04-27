import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DateTime } from 'luxon';
import type {
  BatchEventCreateDto,
  EventCreateDto,
  TrackedUserUpsertDto,
} from '@ai-revenue-manager/shared';
import { QueueName } from '../../queues/queue-names.js';
import { IdempotencyService } from '../../common/idempotency/idempotency.service.js';
import { hashEvent } from '../../common/idempotency/dedupe-hash.js';

@Injectable()
export class IngestService {
  constructor(
    @InjectQueue(QueueName.Ingest) private readonly ingestQueue: Queue,
    private readonly idempotency: IdempotencyService,
  ) {}

  /**
   * Returns canonical UTC ISO string for an event timestamp.
   * If raw is provided (already validated as ISO with offset by Zod), normalize to UTC.
   * Otherwise, use DateTime.utc() as the receive time.
   */
  normalizeOccurredAt(raw?: string): string {
    if (raw) {
      const dt = DateTime.fromISO(raw, { setZone: true });
      if (!dt.isValid) {
        throw new BadRequestException({
          errors: [
            {
              code: 'validation',
              message: `Invalid timestamp: ${dt.invalidReason}`,
              field: 'timestamp',
            },
          ],
        });
      }
      return dt.toUTC().toISO()!;
    }
    return DateTime.utc().toISO()!;
  }

  async enqueueUserUpsert(projectId: string, dto: TrackedUserUpsertDto): Promise<void> {
    await this.ingestQueue.add('user.upsert', { projectId, dto });
  }

  async enqueueEvent(projectId: string, ip: string | null, dto: EventCreateDto): Promise<void> {
    const occurredAtIso = this.normalizeOccurredAt(dto.timestamp);
    const dedupeHash = hashEvent(dto.external_user_id, dto.name, occurredAtIso);
    const claimed = await this.idempotency.tryClaim(projectId, dedupeHash);
    if (!claimed) return;
    await this.ingestQueue.add('event.create', { projectId, ip, dto, occurredAtIso });
  }

  async enqueueBatch(
    projectId: string,
    ip: string | null,
    dto: BatchEventCreateDto,
  ): Promise<void> {
    for (const ev of dto.events) {
      await this.enqueueEvent(projectId, ip, ev);
    }
  }
}
