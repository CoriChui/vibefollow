import { HttpClient } from './client.js';
import { UsersAPI } from './resources/users.js';
import { EventsAPI } from './resources/events.js';
import { Webhooks } from './webhooks.js';
import type { VibeFollowOptions } from './types.js';

/**
 * Entry point for the VibeFollow SDK. Construct once per process with your
 * API key, then use the resource APIs:
 *
 *   const vf = new VibeFollow({ apiKey: process.env.VIBEFOLLOW_API_KEY! });
 *   await vf.users.identify('usr_42', { email: 'jane@acme.io' });
 *   await vf.users.signedUp('usr_42', { plan: 'pro' });
 *   const event = vf.webhooks.constructEvent(rawBody, sigHeader, secret);
 */
export class VibeFollow {
  readonly users: UsersAPI;
  readonly events: EventsAPI;
  readonly webhooks: Webhooks;

  constructor(options: VibeFollowOptions) {
    const http = new HttpClient({
      apiKey: options.apiKey,
      baseUrl: (options.baseUrl ?? 'https://api.vibefollow.com').replace(/\/$/, ''),
      timeoutMs: options.timeoutMs ?? 10_000,
      maxRetries: options.maxRetries ?? 2,
      fetchImpl: options.fetchImpl ?? globalThis.fetch,
    });
    this.users = new UsersAPI(http);
    this.events = new EventsAPI(http);
    this.webhooks = new Webhooks();
  }
}

/**
 * @deprecated Use `VibeFollow` instead. This alias exists for the
 * `@ai-revenue-manager/sdk` → `@vibefollow/sdk` rename and will be
 * removed in v2.0.0.
 */
export { VibeFollow as AIFollowups };

// Public type re-exports — keep this list curated; do not re-export internals.
export type {
  VibeFollowOptions,
  IdentifyTraits,
  EventProperties,
  StandardEventName,
  WebhookEvent,
  EmailOpenedEvent,
  EmailClickedEvent,
  EmailBouncedEvent,
  EmailRepliedEvent,
  EmailUnsubscribedEvent,
  BulkUserRecord,
  BulkEventRecord,
  BulkIngestError,
  BulkIngestResponse,
} from './types.js';
export { STANDARD_EVENT_NAMES, BULK_INGEST_MAX_RECORDS } from './types.js';

// Backfill helper — chunk a large array into ≤1000-record slices.
export { chunk } from './chunk.js';

// Public error re-exports — customers will catch these.
export {
  VibeFollowError,
  AuthError,
  ValidationError,
  RateLimitError,
  ServerError,
  NetworkError,
  WebhookSignatureError,
} from './errors.js';

// Version constant — useful for User-Agent debugging on the consumer side.
export { SDK_VERSION } from './version.js';
