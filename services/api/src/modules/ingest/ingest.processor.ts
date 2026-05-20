import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { DateTime } from 'luxon';
import { Prisma } from '@prisma/client';
import { QueueName } from '../../queues/queue-names.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GeoIpService } from '../../common/geoip/geoip.service.js';
import { LifecycleService } from '../lifecycle/lifecycle.service.js';
import type { TrackedUserUpsertDto, EventCreateDto } from '@ai-revenue-manager/shared';

function toJson(v: Record<string, unknown> | undefined): Prisma.InputJsonValue {
  return (v ?? {}) as unknown as Prisma.InputJsonValue;
}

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

  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoIpService,
    private readonly lifecycle: LifecycleService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'user.upsert') return this.handleUserUpsert(job.data as UserUpsertJob);
    if (job.name === 'event.create') return this.handleEventCreate(job.data as EventCreateJob);
    this.logger.warn({ jobName: job.name }, 'Unknown job type — discarding');
  }

  private async handleUserUpsert({ projectId, dto }: UserUpsertJob): Promise<void> {
    const existing = await this.prisma.trackedUser.findUnique({
      where: { projectId_externalUserId: { projectId, externalUserId: dto.external_user_id } },
    });
    if (!existing) {
      await this.prisma.trackedUser.create({
        data: {
          projectId,
          externalUserId: dto.external_user_id,
          email: dto.email ?? null,
          timezone: dto.timezone ?? null,
          traits: toJson(dto.traits),
        },
      });
      return;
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
  }

  private async handleEventCreate({
    projectId,
    ip,
    dto,
    occurredAtIso,
  }: EventCreateJob): Promise<void> {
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
          },
        });
        createdNow = true;
      }
      // Lazy GeoIP: only if newly created OR timezone is null AND ip is non-null/non-private
      if ((createdNow || !user.timezone) && ip) {
        try {
          const tz = await this.geo.resolveTimezone(ip);
          if (tz) {
            await tx.trackedUser.update({ where: { id: user.id }, data: { timezone: tz } });
            user.timezone = tz;
          }
        } catch {
          // Defense-in-depth: GeoIP must NEVER fail an event. Already handled inside service.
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
        // First-event-ever hook for the concierge state machine (M2 of
        // chat-first onboarding). The WHERE clause makes this idempotent:
        // once the column is set, subsequent ingestions for the same
        // project no-op without locking. The Prisma docs are explicit
        // that `update` with a non-matching `where` returns count = 0
        // rather than throwing.
        await tx.project.updateMany({
          where: { id: projectId, firstEventReceivedAt: null },
          data: { firstEventReceivedAt: new Date() },
        });
      } catch (err) {
        // events_dedupe_unique on (project_id, tracked_user_id, name, occurred_at)
        // is the durable dedupe authority — the Redis TTL hash in
        // IngestService.enqueueEvent is just a fast-path optimisation. A retry
        // outside the 5-minute Redis window, or a Redis eviction / outage, can
        // still race two workers into create(). On a P2002 collision we treat
        // the event as already-ingested and bail out of the rest of this
        // transaction (no lastEventAt bump, no plan denormalisation, no
        // lifecycle recompute) — the original ingest already did all of that.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          this.logger.log(
            { projectId, trackedUserId: user.id, eventName: dto.name },
            'event.create deduplicated by unique index — skipping side effects',
          );
          return;
        }
        throw err;
      }
      // Bump last_event_at to max(current, occurredAt)
      if (!user.lastEventAt || user.lastEventAt < occurredAt) {
        await tx.trackedUser.update({
          where: { id: user.id },
          data: { lastEventAt: occurredAt },
        });
      }
      // Plan denormalization — keeps the tracked_user row in sync with the
      // user's current plan so audience filters, the LLM prompt, and dashboards
      // can read plan info without scanning the events table.
      //
      // SNAPSHOT SEMANTICS: each `subscription_changed` payload is treated as
      // the user's NEW full plan state, not a patch — fields not present in
      // the payload are explicitly nulled. This matches Stripe webhook /
      // Segment-style conventions and avoids the "downgrade to free" hazard
      // where stale planInterval/planMrr would otherwise get fed into the LLM
      // prompt and mislead Claude about a user who's no longer paying.
      // `subscription_cancelled` clears all plan fields so audience filters
      // like "all yearly subscribers" don't return cancelled users.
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
      // Recompute lifecycle stage + engagement score atomically with the event insert.
      // Lifecycle errors intentionally propagate to fail the transaction and allow BullMQ retry.
      await this.lifecycle.recomputeForUser(tx, projectId, user.id);
    });
  }
}
