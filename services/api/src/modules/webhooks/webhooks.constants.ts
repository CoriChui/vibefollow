/**
 * Outbound-webhook emission constants.
 *
 * Single source of truth for the retry schedule, supported event types, and
 * signature-header conventions. The retry schedule mirrors `vibefollow-webhooks/`
 * documentation in the SDK README so customers can pre-empt the delivery cadence
 * (e.g. when designing their own idempotency cache TTL).
 *
 * Attempt-counting convention:
 *   • A delivery row starts with `attempts = 0`.
 *   • The worker increments `attempts` BEFORE dispatching the HTTP call, so
 *     after the first run `attempts = 1`.
 *   • On failure, retry delay = RETRY_DELAYS_MS[attempts - 1]. That is:
 *       attempts=1 failed  → delay RETRY_DELAYS_MS[0] = 1m
 *       attempts=2 failed  → delay RETRY_DELAYS_MS[1] = 5m
 *       …
 *       attempts=5 failed  → delay RETRY_DELAYS_MS[4] = 12h
 *       attempts=6 failed  → no delay; row flips to 'failed' (MAX_ATTEMPTS)
 *   • Total = 1 initial attempt + 5 retries = 6 calls before giving up.
 */

export const WEBHOOK_EMISSION_QUEUE_NAME = 'webhook-emission' as const;

export const WEBHOOK_DELIVER_JOB_NAME = 'deliver' as const;

/**
 * Retry back-off schedule. Indexed by `attempts - 1` after a failed dispatch.
 *
 *   1m → 5m → 30m → 2h → 12h → 24h
 *
 * The trailing 24h delay is unused under MAX_ATTEMPTS=6 (no 7th attempt) but is
 * kept in the array so the docs and the code agree at a glance. If a future
 * change raises MAX_ATTEMPTS, the worker will naturally consume more of the
 * schedule without code edits.
 */
export const RETRY_DELAYS_MS: readonly number[] = [
  60_000, // 1 minute
  300_000, // 5 minutes
  1_800_000, // 30 minutes
  7_200_000, // 2 hours
  43_200_000, // 12 hours
  86_400_000, // 24 hours
] as const;

/**
 * Maximum number of HTTP dispatch attempts per delivery (initial + 5 retries).
 * On the 6th failure the worker stops scheduling retries and marks the row
 * `failed`. Customers can manually re-queue via the dashboard's redeliver
 * endpoint.
 */
export const MAX_ATTEMPTS = 6 as const;

/**
 * Event types this service emits. Matches the SDK's `WebhookEvent` union
 * (packages/sdk/src/types.ts). Empty `events[]` on a `WebhookEndpoint` means
 * the endpoint is subscribed to ALL supported types.
 */
export const SUPPORTED_EVENT_TYPES = [
  'email.opened',
  'email.clicked',
  'email.bounced',
  'email.replied',
  'email.unsubscribed',
] as const;

export type SupportedEventType = (typeof SUPPORTED_EVENT_TYPES)[number];

/**
 * Header carrying `t=<unix>,v1=<hex>`. Capitalisation intentionally mirrors
 * Stripe's `Stripe-Signature` shape — customers using a Stripe-style verifier
 * see a familiar layout. The SDK reads it case-insensitively.
 */
export const SIGNATURE_HEADER = 'X-Vibefollow-Signature' as const;

/**
 * Replay-protection tolerance window. The SDK rejects any signature whose `t`
 * differs from now by more than this many seconds. We sign with `now()` so the
 * worker is well within tolerance even on slow networks; the field exists so
 * the constant stays co-located with its peer in the SDK (DEFAULT_TOLERANCE_SECONDS).
 */
export const SIGNATURE_TOLERANCE_SECONDS = 300 as const;
