/**
 * WebhookEmitter — the public surface lifecycle code calls to fan out a single
 * domain event to all of a project's matching webhook endpoints.
 *
 * Responsibilities:
 *   1. Validate `eventType` against the supported union (defence in depth — DTOs
 *      validate on the controller side; this guards backend callers).
 *   2. Find every active `WebhookEndpoint` in the project subscribed to the event
 *      (subscribed = `events` array contains the type OR is empty = "all events").
 *   3. Persist one `WebhookEventDelivery` row per matching endpoint with the
 *      event-data payload, status='pending'.
 *   4. Enqueue one BullMQ `deliver` job per delivery so the processor can sign
 *      + POST asynchronously.
 *
 * Idempotency:
 *   Lifecycle sources (email.opened tracker pixel, click tracker, Postmark inbound,
 *   one-click unsubscribe) all have their own at-least-once retry semantics. Once
 *   those sources are wired (separate task), the `idempotencyKey` param should be
 *   used to dedupe re-fires by `(projectId, eventType, idempotencyKey)`. Today the
 *   public surface accepts the param but does not enforce the dedup — every call
 *   creates fresh delivery rows. See TODO inside.
 */

import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Prisma, WebhookEventDelivery } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import {
  SUPPORTED_EVENT_TYPES,
  SupportedEventType,
  WEBHOOK_DELIVER_JOB_NAME,
  WEBHOOK_EMISSION_QUEUE_NAME,
} from './webhooks.constants.js';

export interface EmitOpts {
  projectId: string;
  eventType: SupportedEventType;
  /**
   * The `data` block of the eventual webhook envelope. The processor wraps this
   * in `{ type, id, created, data }` at send time (the `id` becomes the
   * `WebhookEventDelivery.id`).
   */
  data: Record<string, unknown>;
  /**
   * Lifecycle-source-supplied deduplication key. Reserved — see file header.
   * Provided today so call sites can already pass it and we don't have to
   * thread a new param through later.
   */
  idempotencyKey?: string;
}

export interface EmitResult {
  /** One row per dispatched delivery. Empty when no endpoints subscribe. */
  deliveries: WebhookEventDelivery[];
}

@Injectable()
export class WebhookEmitter {
  private readonly logger = new Logger(WebhookEmitter.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(WEBHOOK_EMISSION_QUEUE_NAME) private readonly queue: Queue,
  ) {}

  /**
   * Fan-out a single event to all matching endpoints. Returns the list of
   * delivery rows created — callers may log it or attach it to an outer audit
   * trail, but the canonical record lives in `webhook_event_deliveries`.
   *
   * Errors:
   *   • 400 BadRequest when `eventType` is not in SUPPORTED_EVENT_TYPES.
   */
  async emit(opts: EmitOpts): Promise<EmitResult> {
    if (!SUPPORTED_EVENT_TYPES.includes(opts.eventType)) {
      throw new BadRequestException({
        code: 'unsupported_event_type',
        message: `Event type "${opts.eventType}" is not supported`,
      });
    }

    // TODO(follow-up): once lifecycle sources are wired, dedupe by
    // (projectId, eventType, idempotencyKey) before issuing the queries below.
    // Today the public surface accepts the key but performs no lookup — the
    // sources aren't live yet so duplicates can't happen.
    void opts.idempotencyKey;

    // Pull every endpoint subscribed to this event. A row's `events` column is
    // either explicit (`['email.opened', …]`) or an empty array meaning "all".
    // Postgres `?` array-contains plus `cardinality = 0` covers both, but
    // Prisma's `hasSome` is the readable equivalent; the empty-array branch
    // we handle with a separate `equals: []`.
    const endpoints = await this.prisma.webhookEndpoint.findMany({
      where: {
        projectId: opts.projectId,
        status: 'active',
        OR: [{ events: { has: opts.eventType } }, { events: { equals: [] } }],
      },
      select: { id: true, url: true },
    });

    if (endpoints.length === 0) {
      this.logger.debug(
        { projectId: opts.projectId, eventType: opts.eventType },
        'no matching endpoints — skipping',
      );
      return { deliveries: [] };
    }

    const deliveries: WebhookEventDelivery[] = [];
    for (const endpoint of endpoints) {
      const delivery = await this.prisma.webhookEventDelivery.create({
        data: {
          endpointId: endpoint.id,
          eventType: opts.eventType,
          payload: opts.data as Prisma.InputJsonValue,
          status: 'pending',
          attempts: 0,
        },
      });
      deliveries.push(delivery);

      // jobId = deliveryId keeps BullMQ from double-queueing the same delivery
      // if a retry path ever re-enters this method by accident.
      await this.queue.add(
        WEBHOOK_DELIVER_JOB_NAME,
        { deliveryId: delivery.id, attempt: 0 },
        { jobId: delivery.id, removeOnComplete: 1000, removeOnFail: 1000 },
      );
    }

    this.logger.log(
      {
        projectId: opts.projectId,
        eventType: opts.eventType,
        endpointCount: endpoints.length,
      },
      'webhook event fanned out',
    );

    return { deliveries };
  }
}
