import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DateTime } from 'luxon';
import { Prisma } from '@prisma/client';
import type {
  BatchEventCreateDto,
  EventCreateDto,
  TrackedUserUpsertDto,
} from '@ai-revenue-manager/shared';
import { QueueName } from '../../queues/queue-names.js';
import { IdempotencyService } from '../../common/idempotency/idempotency.service.js';
import { hashEvent } from '../../common/idempotency/dedupe-hash.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GeoIpService } from '../../common/geoip/geoip.service.js';
import { LifecycleService } from '../lifecycle/lifecycle.service.js';
import { computeMatchStatus } from './levenshtein.js';
import type { RecentEventRow } from './ingest.controller.js';

function toJson(v: Record<string, unknown> | undefined): Prisma.InputJsonValue {
  return (v ?? {}) as unknown as Prisma.InputJsonValue;
}

@Injectable()
export class IngestService {
  private readonly logger = new Logger(IngestService.name);

  constructor(
    @InjectQueue(QueueName.Ingest) private readonly ingestQueue: Queue,
    private readonly idempotency: IdempotencyService,
    private readonly prisma: PrismaService,
    private readonly geo: GeoIpService,
    private readonly lifecycle: LifecycleService,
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

  async enqueueUserUpsert(
    projectId: string,
    dto: TrackedUserUpsertDto,
    options: { suppressTriggers?: boolean } = {},
  ): Promise<void> {
    await this.ingestQueue.add('user.upsert', {
      projectId,
      dto,
      suppressTriggers: options.suppressTriggers ?? false,
    });
  }

  async enqueueEvent(
    projectId: string,
    ip: string | null,
    dto: EventCreateDto,
    options: { suppressTriggers?: boolean } = {},
  ): Promise<void> {
    const occurredAtIso = this.normalizeOccurredAt(dto.timestamp);
    const dedupeHash = hashEvent(dto.external_user_id, dto.name, occurredAtIso);
    const claimed = await this.idempotency.tryClaim(projectId, dedupeHash);
    if (!claimed) return;
    await this.ingestQueue.add('event.create', {
      projectId,
      ip,
      dto,
      occurredAtIso,
      suppressTriggers: options.suppressTriggers ?? false,
    });
  }

  async enqueueBatch(
    projectId: string,
    ip: string | null,
    dto: BatchEventCreateDto,
  ): Promise<void> {
    for (const ev of dto.events) {
      await this.enqueueEvent(projectId, ip, ev, { suppressTriggers: dto.suppressTriggers });
    }
  }

  /**
   * Queue-depth backpressure for the bulk endpoints. Returns true when the
   * BullMQ ingest queue has more than `cap` jobs waiting or delayed —
   * callers should return 429 to keep a runaway backfill script from
   * starving the rest of the system. 50k is a generous default (10x the
   * normal hourly throughput) so steady-state traffic never trips this.
   */
  async isQueueOverloaded(cap: number = 50_000): Promise<boolean> {
    const counts = await this.ingestQueue.getJobCounts('waiting', 'delayed');
    const total = (counts.waiting ?? 0) + (counts.delayed ?? 0);
    return total > cap;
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

  /**
   * Return one row per distinct event name received for a project, with
   * count and last-seen timestamp. Drives the "Received events" panel on
   * the trigger-rules settings page so the founder can see which events
   * have actually arrived and which standard ones are still pending.
   *
   * Each row carries the levenshtein-classified `matchStatus` (standard /
   * near-miss / custom) and `nearMissTo` hint when applicable — same shape
   * the recent-events surface uses, so the FE renders both with one code
   * path.
   *
   * Sorted by count DESC then name ASC so the highest-volume event sits
   * on top. Pure aggregation — no event ID payload, no PII.
   */
  async summarizeEvents(projectId: string): Promise<
    Array<{
      name: string;
      count: number;
      lastSeenAt: string;
      matchStatus: 'standard' | 'near-miss' | 'custom';
      nearMissTo?: string;
    }>
  > {
    const rows = await this.prisma.event.groupBy({
      by: ['name'],
      where: { projectId },
      _count: { _all: true },
      _max: { receivedAt: true },
      orderBy: [{ _count: { name: 'desc' } }, { name: 'asc' }],
    });

    return rows.map((row) => {
      const { matchStatus, nearMissTo } = computeMatchStatus(row.name);
      const lastSeenDate = row._max.receivedAt;
      const lastSeenIso =
        lastSeenDate != null
          ? (DateTime.fromJSDate(lastSeenDate).toUTC().toISO() ?? lastSeenDate.toISOString())
          : '';
      const out: {
        name: string;
        count: number;
        lastSeenAt: string;
        matchStatus: 'standard' | 'near-miss' | 'custom';
        nearMissTo?: string;
      } = {
        name: row.name,
        count: row._count._all,
        lastSeenAt: lastSeenIso,
        matchStatus,
      };
      if (nearMissTo !== undefined) out.nearMissTo = nearMissTo;
      return out;
    });
  }

  // ──────────────────────────────────────────────────────────────────
  // Direct-apply methods (no BullMQ).
  //
  // The BullMQ ingest processor delegates here on the public ingest path.
  // CSV import (and future connectors) call these directly from inside
  // their own worker — going through the queue from worker → queue →
  // worker would add latency and complicate cancellation.
  // ──────────────────────────────────────────────────────────────────

  /**
   * Upsert a TrackedUser by (projectId, externalUserId). Idempotent.
   * Merges traits with the existing row's traits.
   *
   * Suppression flags (`suppressTriggersUntil`, `welcomeSuppressed`) are
   * written ONLY when the user is being created, never on update — once a
   * user carries a flag, a subsequent upsert from another source shouldn't
   * clobber it.
   */
  async applyUserUpsert(
    projectId: string,
    dto: TrackedUserUpsertDto,
    options: { suppressTriggersUntil?: Date | null; welcomeSuppressed?: boolean } = {},
  ): Promise<{ trackedUserId: string; created: boolean }> {
    const existing = await this.prisma.trackedUser.findUnique({
      where: { projectId_externalUserId: { projectId, externalUserId: dto.external_user_id } },
    });
    if (!existing) {
      const created = await this.prisma.trackedUser.create({
        data: {
          projectId,
          externalUserId: dto.external_user_id,
          email: dto.email ?? null,
          timezone: dto.timezone ?? null,
          traits: toJson(dto.traits),
          ...(options.suppressTriggersUntil !== undefined
            ? { suppressTriggersUntil: options.suppressTriggersUntil }
            : {}),
          ...(options.welcomeSuppressed !== undefined
            ? { welcomeSuppressed: options.welcomeSuppressed }
            : {}),
        },
      });
      return { trackedUserId: created.id, created: true };
    }
    const mergedTraits: Record<string, unknown> = {
      ...((existing.traits as Record<string, unknown>) ?? {}),
      ...(dto.traits ?? {}),
    };
    await this.prisma.trackedUser.update({
      where: { id: existing.id },
      data: {
        email: dto.email ?? existing.email,
        timezone: dto.timezone ?? existing.timezone,
        traits: toJson(mergedTraits),
      },
    });
    return { trackedUserId: existing.id, created: false };
  }

  /**
   * Insert an Event, recompute lifecycle, and apply plan denormalization —
   * atomically. Mirrors the original IngestProcessor.handleEventCreate
   * semantics so callers (BullMQ processor + CSV processor) share one
   * source of truth for event-ingest side effects.
   *
   * Idempotent by the `events_dedupe_unique` partial index — duplicate
   * (projectId, trackedUserId, name, occurredAt) rows return without
   * raising, mirroring the queue path's P2002 handling.
   *
   * `options.fromImport`: when true, the synthetic event (e.g. the
   * user_signed_up emitted by a CSV import) does NOT clear the user's
   * suppressTriggersUntil watermark. Real events flowing through the
   * public API leave this as false (default) so they DO clear the
   * watermark — the moment the founder's live system reports a real
   * event, the imported user becomes first-class.
   */
  async applyEventCreate(
    projectId: string,
    ip: string | null,
    dto: EventCreateDto,
    occurredAtIso: string,
    options: { fromImport?: boolean; suppressTriggers?: boolean } = {},
  ): Promise<void> {
    // Both `fromImport` (CSV processor path) and `suppressTriggers`
    // (public API batch path) want the same effect: don't let this
    // event wake the trigger rules for the user. Collapse to a single
    // internal flag so the downstream code only has one branch.
    const skipTriggerDissolution = options.fromImport === true || options.suppressTriggers === true;
    await this.prisma.$transaction(async (tx) => {
      let user = await tx.trackedUser.findUnique({
        where: { projectId_externalUserId: { projectId, externalUserId: dto.external_user_id } },
      });
      let createdNow = false;
      if (!user) {
        user = await tx.trackedUser.create({
          data: {
            projectId,
            externalUserId: dto.external_user_id,
            traits: toJson({}),
            // Public-API caller asked to suppress triggers for this
            // ingest. Set the watermark at creation time so the very
            // first trigger-rules cron tick sees it.
            ...(options.suppressTriggers
              ? { suppressTriggersUntil: new Date('9999-12-31T00:00:00.000Z') }
              : {}),
          },
        });
        createdNow = true;
      } else if (options.suppressTriggers && !user.suppressTriggersUntil) {
        // User already exists but the caller wants this batch to be
        // historical-style. Set the watermark so the next cron tick
        // skips them.
        await tx.trackedUser.update({
          where: { id: user.id },
          data: { suppressTriggersUntil: new Date('9999-12-31T00:00:00.000Z') },
        });
        user.suppressTriggersUntil = new Date('9999-12-31T00:00:00.000Z');
      }
      if ((createdNow || !user.timezone) && ip) {
        try {
          const tz = await this.geo.resolveTimezone(ip);
          if (tz) {
            await tx.trackedUser.update({ where: { id: user.id }, data: { timezone: tz } });
            user.timezone = tz;
          }
        } catch {
          // GeoIP must NEVER fail an event.
        }
      }
      const occurredAt = DateTime.fromISO(occurredAtIso, { setZone: true }).toJSDate();
      try {
        await tx.event.create({
          data: {
            projectId,
            trackedUserId: user.id,
            name: dto.name,
            properties: toJson(dto.properties),
            occurredAt,
          },
        });
        await tx.project.updateMany({
          where: { id: projectId, firstEventReceivedAt: null },
          data: { firstEventReceivedAt: new Date() },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          this.logger.log(
            { projectId, trackedUserId: user.id, eventName: dto.name },
            'event.create deduplicated by unique index — skipping side effects',
          );
          return;
        }
        throw err;
      }
      if (!user.lastEventAt || user.lastEventAt < occurredAt) {
        await tx.trackedUser.update({
          where: { id: user.id },
          data: { lastEventAt: occurredAt },
        });
      }
      // Watermark dissolution — the moment a real (non-import,
      // non-suppressed) event lands, the user becomes a first-class
      // citizen for trigger rules. This is what unblocks imported
      // users who actually do something after the import. Both
      // `fromImport: true` (CSV-synthetic) and `suppressTriggers:
      // true` (public-API caller seeding historical data) skip this
      // so the seed doesn't wake up the same rows it's trying to
      // suppress.
      if (user.suppressTriggersUntil && !skipTriggerDissolution) {
        await tx.trackedUser.update({
          where: { id: user.id },
          data: { suppressTriggersUntil: null },
        });
      }
      if (dto.name === 'subscription_changed' && dto.properties) {
        const props = dto.properties;
        const planUpdate: Prisma.TrackedUserUpdateInput = {
          planName: typeof props.to === 'string' ? props.to : null,
          planInterval:
            typeof props.interval === 'string' &&
            ['monthly', 'yearly', 'lifetime'].includes(props.interval)
              ? props.interval
              : null,
          planMrr:
            typeof props.mrr === 'number' && Number.isFinite(props.mrr)
              ? Math.round(props.mrr)
              : null,
          planChangedAt: occurredAt,
        };
        await tx.trackedUser.update({ where: { id: user.id }, data: planUpdate });
      } else if (dto.name === 'subscription_cancelled') {
        await tx.trackedUser.update({
          where: { id: user.id },
          data: {
            planName: null,
            planInterval: null,
            planMrr: null,
            planChangedAt: occurredAt,
          },
        });
      }
      await this.lifecycle.recomputeForUser(tx, projectId, user.id);
    });
  }
}
