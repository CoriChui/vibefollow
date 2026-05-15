import type { HttpClient } from '../client.js';
import type { EventProperties } from '../types.js';

/**
 * Generic event tracking and batch emission.
 *
 * Mirrors Segment / Mixpanel — reserved-name routing is an API-side concern,
 * not the SDK's. The 9 standard lifecycle names work through `track()` as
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
  batch(options: { maxSize?: number; maxAgeMs?: number } = {}): EventBatch {
    return new EventBatch(this.http, options);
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

  constructor(
    private readonly http: HttpClient,
    options: { maxSize?: number; maxAgeMs?: number },
  ) {
    this.maxSize = options.maxSize ?? 100;
    this.maxAgeMs = options.maxAgeMs ?? 5_000;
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
      body: { events },
    });
  }
}
