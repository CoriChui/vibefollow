/**
 * WebhookEndpointService — CRUD + delivery views for customer-configured
 * webhook endpoints. Every method calls ProjectsService.getOwned() FIRST so
 * cross-tenant access is impossible regardless of which controller route lands
 * here.
 *
 * Signing-secret handling:
 *   • Generated once at create() — 32 random bytes, hex-encoded, `whsec_`
 *     prefixed. The plaintext is returned to the founder ONLY on create();
 *     subsequent reads (list/detail) omit the column entirely.
 *   • Stored AES-256-GCM-encrypted via CryptoService (same scheme as SMTP creds).
 *     The worker decrypts per delivery to compute the HMAC.
 *   • update() does NOT regenerate the secret. A rotate-endpoint surface can
 *     be added later if customers request it.
 */

import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { DateTime } from 'luxon';
import {
  Prisma,
  WebhookDeliveryStatus,
  WebhookEndpoint,
  WebhookEndpointStatus,
  WebhookEventDelivery,
} from '@prisma/client';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../database/prisma.service.js';
import { CryptoService } from '../../common/crypto/crypto.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import {
  SUPPORTED_EVENT_TYPES,
  WEBHOOK_DELIVER_JOB_NAME,
  WEBHOOK_EMISSION_QUEUE_NAME,
} from './webhooks.constants.js';

/** Shape returned by list() and update() — the encrypted bytes never leak. */
export type WebhookEndpointPublic = Omit<WebhookEndpoint, 'signingSecret'>;

/** Shape returned by create() — includes the one-time plaintext secret. */
export interface WebhookEndpointWithSecret extends WebhookEndpointPublic {
  /**
   * One-time plaintext signing secret. Surfaced ONLY on create(); the field
   * is never re-derivable from a stored row (the bytes are AES-GCM-encrypted
   * and the IV is fresh per row). Customers must capture it on the create
   * response.
   */
  signingSecret: string;
}

export interface CreateEndpointInput {
  url: string;
  /** Defaults to [] (= subscribe to ALL supported event types). */
  events?: string[];
}

export interface UpdateEndpointInput {
  url?: string;
  events?: string[];
  status?: WebhookEndpointStatus;
}

export interface ListDeliveriesQuery {
  /** Max rows to return. Capped at 100 by the controller DTO. */
  limit: number;
  /** ISO 8601 cursor — rows with `createdAt < before` are returned. */
  before?: string;
}

export interface ListDeliveriesResult {
  rows: WebhookEventDelivery[];
  total: number;
}

@Injectable()
export class WebhookEndpointService {
  private readonly logger = new Logger(WebhookEndpointService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly projects: ProjectsService,
    @InjectQueue(WEBHOOK_EMISSION_QUEUE_NAME) private readonly queue: Queue,
  ) {}

  /**
   * Lists every endpoint configured for the project, oldest first. The
   * signing-secret bytes column is stripped — callers (controller, anyone) must
   * never see it after the initial create.
   */
  async list(founderId: string, projectId: string): Promise<WebhookEndpointPublic[]> {
    await this.projects.getOwned(founderId, projectId);
    const rows = await this.prisma.webhookEndpoint.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => stripSecret(row));
  }

  /**
   * Creates a new endpoint. Generates a fresh signing secret, encrypts the
   * bytes, returns the public row with the one-time plaintext attached. The
   * customer is responsible for storing the plaintext immediately; we don't
   * retain a recoverable copy.
   */
  async create(
    founderId: string,
    projectId: string,
    input: CreateEndpointInput,
  ): Promise<WebhookEndpointWithSecret> {
    await this.projects.getOwned(founderId, projectId);

    this.validateUrl(input.url);
    const events = this.normalizeEvents(input.events);

    // `whsec_` prefix is purely a visual signal — it has no protocol meaning.
    // Matches the Stripe ergonomic so customers spot leaked secrets in code
    // review without inspecting context.
    const plaintext = `whsec_${randomBytes(32).toString('hex')}`;
    const encrypted = this.crypto.encrypt(plaintext);

    const row = await this.prisma.webhookEndpoint.create({
      data: {
        projectId,
        url: input.url,
        signingSecret: encrypted,
        events,
        status: 'active',
      },
    });

    this.logger.log(
      { projectId, endpointId: row.id, eventCount: events.length },
      'webhook endpoint created',
    );

    return { ...stripSecret(row), signingSecret: plaintext };
  }

  /**
   * Mutates a non-secret subset of fields. Setting `status: 'disabled'` also
   * stamps `disabledAt`; flipping back to `active` clears it.
   *
   * Does NOT rotate the signing secret. If the customer suspects compromise
   * they should delete the endpoint and create a new one (the worker will
   * stop signing with the old secret as soon as the row is removed).
   */
  async update(
    founderId: string,
    projectId: string,
    endpointId: string,
    input: UpdateEndpointInput,
  ): Promise<WebhookEndpointPublic> {
    await this.projects.getOwned(founderId, projectId);

    const existing = await this.requireOwned(projectId, endpointId);

    if (input.url !== undefined) this.validateUrl(input.url);
    const events = input.events !== undefined ? this.normalizeEvents(input.events) : undefined;

    const patch: Prisma.WebhookEndpointUpdateInput = {};
    if (input.url !== undefined) patch.url = input.url;
    if (events !== undefined) patch.events = events;
    if (input.status !== undefined) {
      patch.status = input.status;
      if (input.status === 'disabled' && existing.status !== 'disabled') {
        patch.disabledAt = new Date();
      } else if (input.status === 'active' && existing.status === 'disabled') {
        patch.disabledAt = null;
      }
    }

    const row = await this.prisma.webhookEndpoint.update({
      where: { id: endpointId },
      data: patch,
    });

    return stripSecret(row);
  }

  /**
   * Hard-delete an endpoint. Cascading FK on `webhook_event_deliveries.endpoint_id`
   * removes the historical delivery rows alongside it — the customer asked us
   * to forget the endpoint, so we drop the audit trail too.
   */
  async delete(founderId: string, projectId: string, endpointId: string): Promise<void> {
    await this.projects.getOwned(founderId, projectId);
    await this.requireOwned(projectId, endpointId);

    await this.prisma.webhookEndpoint.delete({ where: { id: endpointId } });
    this.logger.log({ projectId, endpointId }, 'webhook endpoint deleted');
  }

  /**
   * Cursor-paginated delivery history for a single endpoint. Newest first;
   * pass the last row's `createdAt` as `before` for the next page.
   */
  async listDeliveries(
    founderId: string,
    projectId: string,
    endpointId: string,
    query: ListDeliveriesQuery,
  ): Promise<ListDeliveriesResult> {
    await this.projects.getOwned(founderId, projectId);
    await this.requireOwned(projectId, endpointId);

    const where: Prisma.WebhookEventDeliveryWhereInput = { endpointId };
    if (query.before) {
      // Parse via Luxon to honor the project's date-handling rules.
      const dt = DateTime.fromISO(query.before, { zone: 'utc' });
      if (!dt.isValid) {
        throw new BadRequestException({
          code: 'invalid_cursor',
          message: '`before` must be an ISO 8601 timestamp',
        });
      }
      where.createdAt = { lt: dt.toJSDate() };
    }

    const [rows, total] = await Promise.all([
      this.prisma.webhookEventDelivery.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: query.limit,
      }),
      this.prisma.webhookEventDelivery.count({ where: { endpointId } }),
    ]);

    return { rows, total };
  }

  /**
   * Manually re-queue a failed delivery. Only `failed` rows are eligible —
   * `pending`/`in_flight` are already in the worker pipeline, and `delivered`
   * shouldn't be re-sent (the customer would see a duplicate event).
   */
  async redeliver(
    founderId: string,
    projectId: string,
    endpointId: string,
    deliveryId: string,
  ): Promise<{ status: WebhookDeliveryStatus }> {
    await this.projects.getOwned(founderId, projectId);
    await this.requireOwned(projectId, endpointId);

    const delivery = await this.prisma.webhookEventDelivery.findFirst({
      where: { id: deliveryId, endpointId },
    });
    if (!delivery) {
      throw new NotFoundException({
        code: 'delivery_not_found',
        message: 'Delivery not found for this endpoint',
      });
    }

    if (delivery.status !== 'failed') {
      throw new ConflictException({
        code: 'delivery_not_redeliverable',
        message: `Only failed deliveries can be re-sent (current status: ${delivery.status})`,
      });
    }

    await this.prisma.webhookEventDelivery.update({
      where: { id: deliveryId },
      data: {
        status: 'pending',
        attempts: 0,
        nextRetryAt: null,
        responseStatus: null,
        responseBody: null,
      },
    });

    // Distinct jobId so the worker's per-attempt scheme doesn't reject the
    // re-send. `manual:<deliveryId>` is mnemonic in BullMQ inspector tools.
    await this.queue.add(
      WEBHOOK_DELIVER_JOB_NAME,
      { deliveryId, attempt: 0 },
      { jobId: `manual:${deliveryId}:${Date.now()}`, removeOnComplete: 1000, removeOnFail: 1000 },
    );

    this.logger.log({ projectId, endpointId, deliveryId }, 'manual redelivery queued');
    return { status: 'pending' };
  }

  /**
   * Internal: throws 404 if the endpoint does not belong to the project.
   * Used after `projects.getOwned()` to also confirm endpoint scoping.
   */
  private async requireOwned(projectId: string, endpointId: string): Promise<WebhookEndpoint> {
    const row = await this.prisma.webhookEndpoint.findFirst({
      where: { id: endpointId, projectId },
    });
    if (!row) {
      throw new NotFoundException({
        code: 'webhook_endpoint_not_found',
        message: 'Webhook endpoint not found',
      });
    }
    return row;
  }

  /**
   * Normalises + validates the events array. Empty input is allowed and stored
   * as `[]` meaning "subscribe to all". Unknown event types are rejected
   * loudly so customers find typos at create-time.
   */
  private normalizeEvents(events: string[] | undefined): string[] {
    if (!events || events.length === 0) return [];

    const supported = new Set<string>(SUPPORTED_EVENT_TYPES);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const e of events) {
      if (!supported.has(e)) {
        throw new BadRequestException({
          code: 'unsupported_event_type',
          message: `Event type "${e}" is not supported. Supported: ${SUPPORTED_EVENT_TYPES.join(', ')}`,
        });
      }
      if (!seen.has(e)) {
        seen.add(e);
        out.push(e);
      }
    }
    return out;
  }

  /**
   * URL validation — HTTPS-only. Plain HTTP is rejected because the signing
   * scheme only deters in-transit tampering; without TLS, anyone on the path
   * sees the customer's payload.
   */
  private validateUrl(url: string): void {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadRequestException({
        code: 'invalid_url',
        message: 'url must be a valid absolute URL',
      });
    }
    if (parsed.protocol !== 'https:') {
      throw new BadRequestException({
        code: 'invalid_url',
        message: 'url must use the https:// scheme',
      });
    }
  }
}

function stripSecret(row: WebhookEndpoint): WebhookEndpointPublic {
  const { signingSecret: _omit, ...rest } = row;
  void _omit;
  return rest;
}
