/**
 * WebhookEmissionProcessor — BullMQ worker that POSTs signed event envelopes to
 * customer-configured endpoints with bounded retry.
 *
 * Per-job lifecycle:
 *   1. Load delivery + endpoint. If delivery is terminal (`delivered` or
 *      `failed`), return — re-runs are idempotent.
 *   2. Flip delivery to `in_flight`, increment `attempts`.
 *   3. Build the wire envelope `{ type, id, created, data }` from the stored
 *      payload column. The `id` is the delivery row's UUID — customers can de-dupe
 *      on it and we can cross-reference logs from a single id.
 *   4. Decrypt the endpoint's signing secret (AES-256-GCM via CryptoService).
 *      Sign the payload (HMAC-SHA256, stamped now).
 *   5. POST with a 10s AbortController. On 2xx, mark `delivered`. On any other
 *      response or network/timeout error, schedule the next retry (or terminal
 *      `failed` after MAX_ATTEMPTS). All non-2xx classes are retried — even 4xx,
 *      which may reflect transient customer-side bugs (deployments, auth races)
 *      that recover within minutes.
 *
 * Concurrency: 5 — sized for the "moderate fan-out" we expect at MVP. Higher
 * concurrency mostly helps when one customer endpoint is slow; 5 is enough that
 * a single misbehaving target can't hold up the queue forever.
 */

import { Inject, Logger, Optional } from '@nestjs/common';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { DateTime } from 'luxon';
import { WebhookDeliveryStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { CryptoService } from '../../common/crypto/crypto.service.js';
import { WebhookSigner } from './webhook-signer.service.js';
import {
  MAX_ATTEMPTS,
  RETRY_DELAYS_MS,
  SIGNATURE_HEADER,
  WEBHOOK_DELIVER_JOB_NAME,
  WEBHOOK_EMISSION_QUEUE_NAME,
} from './webhooks.constants.js';

/** User-Agent string sent with every webhook POST. Versioned for customer log clarity. */
const USER_AGENT = 'vibefollow-webhooks/1.0' as const;
/** Per-request hard timeout. Customer endpoints that take longer are treated as failures. */
const HTTP_TIMEOUT_MS = 10_000 as const;
/** Truncate the customer's response body in the audit log; we keep enough for debugging. */
const RESPONSE_BODY_MAX_BYTES = 4096 as const;

export interface DeliverJobData {
  deliveryId: string;
  /** Carried for parity with the queue payload; the canonical attempt count lives in the row. */
  attempt: number;
}

@Processor(WEBHOOK_EMISSION_QUEUE_NAME, { concurrency: 5 })
export class WebhookEmissionProcessor extends WorkerHost {
  private readonly logger = new Logger(WebhookEmissionProcessor.name);
  /** Pluggable fetch — tests inject a mock; production uses globalThis.fetch. */
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly signer: WebhookSigner,
    @InjectQueue(WEBHOOK_EMISSION_QUEUE_NAME) private readonly queue: Queue,
    @Optional() @Inject('WEBHOOK_FETCH_IMPL') fetchImpl?: typeof fetch,
  ) {
    super();
    this.fetchImpl = fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  async process(job: Job<DeliverJobData>): Promise<{ status: WebhookDeliveryStatus }> {
    const { deliveryId } = job.data;

    const delivery = await this.prisma.webhookEventDelivery.findUnique({
      where: { id: deliveryId },
      include: { endpoint: true },
    });

    if (!delivery) {
      this.logger.warn({ deliveryId }, 'delivery row missing — dropping job');
      return { status: 'failed' };
    }

    // Idempotent re-runs: a terminal row is a no-op. Happens if BullMQ retries
    // a job that already finished (network blip on the ack path).
    if (delivery.status === 'delivered' || delivery.status === 'failed') {
      this.logger.debug(
        { deliveryId, status: delivery.status },
        'delivery already terminal — skipping',
      );
      return { status: delivery.status };
    }

    const endpoint = delivery.endpoint;
    const attemptNumber = delivery.attempts + 1;

    await this.prisma.webhookEventDelivery.update({
      where: { id: deliveryId },
      data: { status: 'in_flight', attempts: attemptNumber },
    });

    // Wire envelope — keep the shape stable; this is what customers parse.
    const envelope = {
      type: delivery.eventType,
      id: delivery.id,
      created: Math.floor(Date.now() / 1000),
      data: delivery.payload,
    } as const;
    const body = JSON.stringify(envelope);

    let secret: string;
    try {
      secret = this.crypto.decrypt(Buffer.from(endpoint.signingSecret));
    } catch (err) {
      // A corrupt signing secret means the row is unrecoverable until a customer
      // rotates it. Fail terminally so the queue stops thrashing.
      this.logger.error(
        { deliveryId, endpointId: endpoint.id, err: String(err) },
        'failed to decrypt signing secret — marking delivery as failed',
      );
      await this.prisma.webhookEventDelivery.update({
        where: { id: deliveryId },
        data: { status: 'failed', responseBody: 'signing_secret_decrypt_failed' },
      });
      return { status: 'failed' };
    }

    const { header: signatureHeader } = this.signer.sign(body, secret);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);

    let response: Response | null = null;
    let errorMessage: string | null = null;
    try {
      response = await this.fetchImpl(endpoint.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': USER_AGENT,
          [SIGNATURE_HEADER]: signatureHeader,
          'X-Vibefollow-Event-Id': delivery.id,
          'X-Vibefollow-Event-Type': delivery.eventType,
        },
        body,
        signal: controller.signal,
      });
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }

    if (response && response.status >= 200 && response.status < 300) {
      const respBody = await this.safeReadBody(response);
      await this.prisma.webhookEventDelivery.update({
        where: { id: deliveryId },
        data: {
          status: 'delivered',
          responseStatus: response.status,
          responseBody: respBody,
          deliveredAt: new Date(),
          nextRetryAt: null,
        },
      });
      this.logger.log(
        { deliveryId, endpointId: endpoint.id, attempt: attemptNumber, status: response.status },
        'webhook delivered',
      );
      return { status: 'delivered' };
    }

    // Failure path: non-2xx OR network error OR timeout.
    const respStatus = response?.status ?? null;
    const respBody = response ? await this.safeReadBody(response) : (errorMessage ?? 'unknown');

    if (attemptNumber >= MAX_ATTEMPTS) {
      await this.prisma.webhookEventDelivery.update({
        where: { id: deliveryId },
        data: {
          status: 'failed',
          responseStatus: respStatus,
          responseBody: respBody,
          nextRetryAt: null,
        },
      });
      this.logger.warn(
        { deliveryId, endpointId: endpoint.id, attempt: attemptNumber, respStatus },
        'webhook delivery exhausted retries — marked failed',
      );
      return { status: 'failed' };
    }

    // Schedule the next retry. attempts is 1-indexed; RETRY_DELAYS_MS is 0-indexed.
    const delayMs =
      RETRY_DELAYS_MS[attemptNumber - 1] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1] ?? 60_000;
    const nextRetryAt = DateTime.utc().plus({ milliseconds: delayMs }).toJSDate();

    await this.prisma.webhookEventDelivery.update({
      where: { id: deliveryId },
      data: {
        status: 'pending',
        responseStatus: respStatus,
        responseBody: respBody,
        nextRetryAt,
      },
    });

    // Distinct jobId per attempt so BullMQ's per-id dedupe (used by the emitter
    // for the FIRST send) doesn't drop legitimate retries.
    await this.queue.add(
      WEBHOOK_DELIVER_JOB_NAME,
      { deliveryId, attempt: attemptNumber },
      {
        delay: delayMs,
        jobId: `${deliveryId}:${attemptNumber}`,
        removeOnComplete: 1000,
        removeOnFail: 1000,
      },
    );

    this.logger.warn(
      { deliveryId, endpointId: endpoint.id, attempt: attemptNumber, respStatus, delayMs },
      'webhook delivery failed — retry scheduled',
    );
    return { status: 'pending' };
  }

  /**
   * Reads up to 4 KiB of the customer's response body for the audit log.
   * Errors during read are silently swallowed — the body is debug aid, not
   * load-bearing.
   */
  private async safeReadBody(response: Response): Promise<string> {
    try {
      const text = await response.text();
      return text.length > RESPONSE_BODY_MAX_BYTES ? text.slice(0, RESPONSE_BODY_MAX_BYTES) : text;
    } catch {
      return '';
    }
  }
}

/**
 * Helper for the spec — keeps the configurable constants visible without
 * exporting them at the module's top-level.
 */
export const __TEST_ONLY = {
  USER_AGENT,
  HTTP_TIMEOUT_MS,
  RESPONSE_BODY_MAX_BYTES,
} as const;
