import type { HttpClient } from '../client.js';
import { BULK_INGEST_MAX_RECORDS } from '../types.js';
import type { BulkEventRecord, BulkIngestResponse, EventProperties } from '../types.js';

/**
 * Generic event tracking and batch emission.
 *
 * Mirrors Segment / Mixpanel — reserved-name routing is an API-side concern,
 * not the SDK's. The 10 standard lifecycle names work through `track()` as
 * well; prefer `users.<helper>()` for type-safety and discoverability.
 */
export class EventsAPI {
  constructor(private readonly http: HttpClient) {}

  /**
   * Emit a single event. Idempotent on the server when the auto-generated
   * `Idempotency-Key` is preserved across retries (handled by the client).
   */
  async track(eventName: string, userId: string, properties?: EventProperties): Promise<void> {
    await this.http.request({
      method: 'POST',
      path: '/api/v1/events',
      body: {
        external_user_id: userId,
        name: eventName,
        properties: properties ?? {},
      },
    });
  }

  /**
   * In-memory buffer that flushes a batch in one POST. Useful for high-volume
   * clients that want to amortize HTTP overhead. Auto-flushes at `maxSize`
   * events or `maxAgeMs`, or on explicit `flush()`.
   */
  batch(
    options: {
      maxSize?: number;
      maxAgeMs?: number;
      /** See {@link EventBatch} for semantics. Default: false. */
      suppressTriggers?: boolean;
    } = {},
  ): EventBatch {
    return new EventBatch(this.http, options);
  }

  /**
   * Send up to {@link BULK_INGEST_MAX_RECORDS} events in one request — the
   * backfill counterpart to {@link batch()}'s in-memory buffer.
   *
   * Returns the partial-success envelope: per-record validation failures
   * land in `errors[]` with their original array `index`, the rest are
   * queued. Re-importing the same `(user, name, occurredAt)` tuple is a
   * server-side no-op via `events_dedupe_unique`, so a retry after 429 or
   * 5xx is always safe.
   *
   * For backfills larger than 1,000 events, pair with `chunk()`:
   *
   * ```ts
   * import { chunk } from '@vibefollow/sdk';
   * for (const slice of chunk(historicalEvents, 1000)) {
   *   await vf.events.bulk(slice);
   * }
   * ```
   */
  async bulk(records: readonly BulkEventRecord[]): Promise<BulkIngestResponse> {
    if (records.length === 0) {
      return { data: { accepted: 0, rejected: 0, errors: [] }, meta: { received: 0 } };
    }
    if (records.length > BULK_INGEST_MAX_RECORDS) {
      throw new RangeError(
        `events.bulk accepts at most ${BULK_INGEST_MAX_RECORDS} records per call; got ${records.length}. Use chunk() to split larger backfills.`,
      );
    }
    return this.http.request<BulkIngestResponse>({
      method: 'POST',
      path: '/api/v1/events/bulk',
      body: { events: records },
    });
  }
}

interface QueuedEvent {
  external_user_id: string;
  name: string;
  properties: EventProperties;
}

export class EventBatch {
  private queue: QueuedEvent[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private readonly maxSize: number;
  private readonly maxAgeMs: number;
  private readonly suppressTriggers: boolean;

  constructor(
    private readonly http: HttpClient,
    options: {
      maxSize?: number;
      maxAgeMs?: number;
      /**
       * When true, every event in this batch is marked as historical
       * — tracked users touched by the batch get
       * `suppressTriggersUntil` set, so trigger rules (welcome,
       * onboarding_stall, etc.) won't fire for them retroactively.
       *
       * Use this when seeding your existing user base into Vibefollow.
       * Switch back to `false` (the default) for real-time signups.
       */
      suppressTriggers?: boolean;
    } = {},
  ) {
    this.maxSize = options.maxSize ?? 100;
    this.maxAgeMs = options.maxAgeMs ?? 5_000;
    this.suppressTriggers = options.suppressTriggers ?? false;
  }

  /** Enqueue an event; auto-flushes when the buffer fills or the age timer fires. */
  track(eventName: string, userId: string, properties: EventProperties = {}): void {
    this.queue.push({ external_user_id: userId, name: eventName, properties });
    if (this.queue.length >= this.maxSize) {
      void this.flush();
    } else if (!this.timer) {
      this.timer = setTimeout(() => void this.flush(), this.maxAgeMs);
    }
  }

  /** Drain the queue and POST to `/api/v1/events/batch`. No-op when empty. */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.queue.length === 0) return;
    const events = this.queue;
    this.queue = [];
    await this.http.request({
      method: 'POST',
      path: '/api/v1/events/batch',
      body: { events, suppressTriggers: this.suppressTriggers },
    });
  }
}
