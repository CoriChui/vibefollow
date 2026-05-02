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
import { PrismaService } from '../../database/prisma.service.js';
import { computeMatchStatus } from './levenshtein.js';
import type { RecentEventRow } from './ingest.controller.js';

@Injectable()
export class IngestService {
  constructor(
    @InjectQueue(QueueName.Ingest) private readonly ingestQueue: Queue,
    private readonly idempotency: IdempotencyService,
    private readonly prisma: PrismaService,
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
      return dt.toUTC().toISO();
    }
    return DateTime.utc().toISO();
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

  /**
   * Return the last `limit` events for a specific tracked user within a project,
   * ordered by received_at DESC. Used by the AI engine to build the "Recent activity"
   * prompt section.
   */
  async listRecentEventsForUser(
    projectId: string,
    trackedUserId: string,
    limit: number = 20,
  ): Promise<Array<{ name: string; properties: Record<string, unknown>; receivedAt: Date }>> {
    const rows = await this.prisma.event.findMany({
      where: { projectId, trackedUserId },
      orderBy: { receivedAt: 'desc' },
      take: limit,
      select: {
        name: true,
        properties: true,
        receivedAt: true,
      },
    });

    return rows.map((row) => ({
      name: row.name,
      properties: (row.properties as Record<string, unknown>) ?? {},
      receivedAt: row.receivedAt,
    }));
  }

  /**
   * Return the last `limit` events for a project, ordered by received_at DESC.
   * Computes matchStatus + nearMissTo inline (no schema changes — derived at read time).
   */
  async listRecentEvents(projectId: string, limit: number): Promise<RecentEventRow[]> {
    const rows = await this.prisma.event.findMany({
      where: { projectId },
      orderBy: { receivedAt: 'desc' },
      take: limit,
      select: {
        id: true,
        name: true,
        properties: true,
        receivedAt: true,
        trackedUser: { select: { externalUserId: true } },
      },
    });

    return rows.map((row) => {
      const { matchStatus, nearMissTo } = computeMatchStatus(row.name);
      const result: RecentEventRow = {
        id: row.id,
        name: row.name,
        properties: (row.properties as Record<string, unknown>) ?? {},
        receivedAt:
          DateTime.fromJSDate(row.receivedAt).toUTC().toISO() ?? row.receivedAt.toISOString(),
        userId: row.trackedUser.externalUserId,
        matchStatus,
      };
      if (nearMissTo !== undefined) {
        result.nearMissTo = nearMissTo;
      }
      return result;
    });
  }
}
