# VibeFollow SDK — implementation plan

Status: ready to execute Phase S1.
Authored 2026-05-15.

This is the developer-facing implementation guide for `@vibefollow/sdk` v1. The higher-level rationale and phasing lives in `.planning/vibefollow-sdk.md`; this document is what the engineer (human or agent) follows to actually write the code.

## 0. Locked decisions (from product review)

| # | Decision | Value |
| --- | --- | --- |
| 1 | Public class name | `VibeFollow` (camelcase, capital F) |
| 2 | API path prefix | `/api/v1` |
| 3 | Webhook payload spec | Specced upfront — see §6 |
| 4 | API key prefix scheme | Stripe-style `sk_live_<uuid>` and `sk_test_<uuid>` |
| 5 | npm org | `vibefollow` (registered; `NPM_TOKEN` already in GitLab) |

## 1. Repo + package layout

```
packages/sdk/
├── package.json                     # rename + version 1.0.0 + publishConfig
├── README.md                        # NEW — quickstart, install, usage, errors, webhooks
├── tsconfig.json
├── vitest.config.ts                 # already exists implicitly via package.json script
├── src/
│   ├── index.ts                     # public re-exports only — class, errors, types, webhooks
│   ├── version.ts                   # NEW — exports const SDK_VERSION (single source of truth)
│   ├── client.ts                    # NEW — HttpClient: fetch + retries + timeout + idempotency + UA
│   ├── errors.ts                    # NEW — typed error class hierarchy
│   ├── webhooks.ts                  # NEW — constructEvent, WebhookSignatureError
│   ├── types.ts                     # NEW — IdentifyTraits, EventProperties, WebhookEvent union
│   ├── resources/
│   │   ├── users.ts                 # MOVED — UsersAPI + 9 lifecycle helpers
│   │   └── events.ts                # NEW — EventsAPI (track + batch)
│   └── __tests__/
│       ├── client.test.ts           # NEW
│       ├── errors.test.ts           # NEW
│       ├── webhooks.test.ts         # NEW
│       ├── users.test.ts            # MOVED — current index.test.ts (lifecycle helpers, identify)
│       └── events.test.ts           # NEW (track + batch + flush)
```

Net delta vs current state:
- 8 new source files (~400–450 lines)
- 4 new test files (~250–300 lines)
- 1 new README (~200 lines markdown)
- Move + rename of the existing test file
- `package.json` rename + publish config

## 2. `package.json` changes

```diff
 {
-  "name": "@ai-revenue-manager/sdk",
-  "version": "0.0.0",
-  "private": true,
+  "name": "@vibefollow/sdk",
+  "version": "1.0.0",
+  "description": "Official TypeScript SDK for VibeFollow — AI follow-ups that convert SaaS signups.",
+  "homepage": "https://docs.vibefollow.com/sdk",
+  "license": "MIT",
+  "repository": {
+    "type": "git",
+    "url": "https://gitlab.com/studio-main/vibefollow.git",
+    "directory": "packages/sdk"
+  },
+  "keywords": ["vibefollow", "lifecycle", "email", "saas", "events", "analytics"],
+  "publishConfig": { "access": "public" },
   "type": "module",
   "main": "./dist/index.js",
   "types": "./dist/index.d.ts",
   "exports": {
     ".": {
       "import": "./dist/index.js",
       "types": "./dist/index.d.ts"
     }
   },
   "files": ["dist", "README.md"],
   "scripts": {
     "build": "tsc",
     "lint": "eslint src",
     "check-types": "tsc --noEmit",
-    "test": "vitest run"
+    "test": "vitest run",
+    "prepublishOnly": "pnpm test && pnpm build"
   },
-  "dependencies": {
-    "@ai-revenue-manager/shared": "workspace:*"
-  },
+  "dependencies": {},
   ...
 }
```

Note on `@ai-revenue-manager/shared` removal: the SDK pulls `STANDARD_EVENT_NAMES` from shared today. We have two options:

**Option A (recommended)** — inline the canonical event names into the SDK source. Adds ~10 lines, removes the workspace-cycle, ships a self-contained npm package. The lifecycle engine and SDK can still be cross-tested at the integration layer (the API rejects unknown event names per zod schema).

**Option B** — keep `@ai-revenue-manager/shared` as a runtime dependency. Cleaner conceptually but requires also publishing `@ai-revenue-manager/shared` to npm (or vendoring it into the SDK at build time via a bundler). More moving parts.

Going with **A**. The SDK is the contract for what event names exist; the lifecycle engine reads from the same canonical list at build time via shared (the API still imports `@ai-revenue-manager/shared` internally — the SDK just stops being a downstream of it).

## 3. `src/version.ts`

```ts
// Single source of truth for the SDK version. Imported by client.ts to set
// the User-Agent header on every outbound request — lets the API alert on
// outdated clients in production logs.
export const SDK_VERSION = '1.0.0';
```

Bump this on every release. Yes, by hand. Yes, that's fine for now — a 1-line release-ritual mistake costs nothing.

## 4. `src/types.ts`

```ts
// ── Public types ──────────────────────────────────────────────────────────

export interface VibeFollowOptions {
  /** API key — sk_live_… or sk_test_… */
  apiKey: string;
  /** Base URL. Defaults to 'https://api.vibefollow.com'. */
  baseUrl?: string;
  /** Per-request timeout in ms. Defaults to 10000 (10s). */
  timeoutMs?: number;
  /** Max retries on 429/5xx/network. Defaults to 2. */
  maxRetries?: number;
  /** Injectable fetch (testing, edge runtimes). Defaults to globalThis.fetch. */
  fetchImpl?: typeof fetch;
}

export interface IdentifyTraits {
  email?: string;
  name?: string;
  plan?: string;
  signupDate?: string;
  company?: string;
  role?: string;
  [k: string]: unknown;
}

export type EventProperties = Record<string, unknown>;

/**
 * Canonical 9 lifecycle event names. Inlined from
 * @ai-revenue-manager/shared at SDK build time (see §2 Option A).
 */
export const STANDARD_EVENT_NAMES = [
  'user_signed_up',
  'trial_started',
  'feature_used',
  'onboarding_step',
  'subscription_changed',
  'subscription_cancelled',
  'payment_failed',
  'trial_expiring',
  'user_invited',
] as const;
export type StandardEventName = (typeof STANDARD_EVENT_NAMES)[number];

// ── Webhook event union — see §6 for the full payload shape per type ──────

export type WebhookEvent =
  | EmailOpenedEvent
  | EmailClickedEvent
  | EmailBouncedEvent
  | EmailRepliedEvent
  | EmailUnsubscribedEvent;

export interface EmailOpenedEvent {
  type: 'email.opened';
  id: string;            // event id, idempotent
  created: number;       // unix seconds
  data: {
    draftId: string;
    projectId: string;
    externalUserId: string;
    messageId: string;   // postmark message id
    openedAt: string;    // iso8601
  };
}

export interface EmailClickedEvent {
  type: 'email.clicked';
  id: string;
  created: number;
  data: {
    draftId: string;
    projectId: string;
    externalUserId: string;
    messageId: string;
    url: string;
    clickedAt: string;
  };
}

export interface EmailBouncedEvent {
  type: 'email.bounced';
  id: string;
  created: number;
  data: {
    draftId: string;
    projectId: string;
    externalUserId: string;
    messageId: string;
    bounceType: 'hard' | 'soft' | 'transient' | 'complaint' | 'unknown';
    reason?: string;
    bouncedAt: string;
  };
}

export interface EmailRepliedEvent {
  type: 'email.replied';
  id: string;
  created: number;
  data: {
    draftId: string;
    projectId: string;
    externalUserId: string;
    messageId: string;
    replyBody: string;   // plain text
    tone: 'positive' | 'neutral' | 'negative' | 'unsubscribe_request';
    receivedAt: string;
  };
}

export interface EmailUnsubscribedEvent {
  type: 'email.unsubscribed';
  id: string;
  created: number;
  data: {
    projectId: string;
    externalUserId: string;
    email: string;
    source: 'one_click' | 'reply_request' | 'manual';
    unsubscribedAt: string;
  };
}
```

## 5. `src/errors.ts`

```ts
// Base class — every SDK-thrown error extends this.
export class VibeFollowError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'VibeFollowError';
  }
}

/** 401 / 403 — API key missing, invalid, or revoked. */
export class AuthError extends VibeFollowError {
  constructor(message: string, status: number, code?: string) {
    super(message, status, code);
    this.name = 'AuthError';
  }
}

/** 422 — request body failed validation. Surfaces the failed field when available. */
export class ValidationError extends VibeFollowError {
  constructor(
    message: string,
    public readonly field?: string,
    code?: string,
  ) {
    super(message, 422, code);
    this.name = 'ValidationError';
  }
}

/** 429 — rate limited. retryAfterMs is parsed from Retry-After header. */
export class RateLimitError extends VibeFollowError {
  constructor(
    message: string,
    public readonly retryAfterMs: number,
  ) {
    super(message, 429, 'rate_limited');
    this.name = 'RateLimitError';
  }
}

/** 5xx — server problem. Retryable by definition; surfaced when retries are exhausted. */
export class ServerError extends VibeFollowError {
  constructor(message: string, status: number) {
    super(message, status);
    this.name = 'ServerError';
  }
}

/** Network / fetch rejection / timeout. status=0. */
export class NetworkError extends VibeFollowError {
  constructor(
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message, 0);
    this.name = 'NetworkError';
  }
}

/** Webhook HMAC verification failed or timestamp outside tolerance. */
export class WebhookSignatureError extends VibeFollowError {
  constructor(message: string) {
    super(message, 0, 'webhook_signature_invalid');
    this.name = 'WebhookSignatureError';
  }
}
```

Mapping table for status codes → error class (used by `client.ts`):

| Status | Class | Retryable? |
| --- | --- | --- |
| 401 / 403 | `AuthError` | No |
| 404 | `VibeFollowError` (generic) | No |
| 422 | `ValidationError` | No |
| 429 | `RateLimitError` | Yes — respect `Retry-After` |
| 500 / 502 / 503 / 504 | `ServerError` | Yes — exponential backoff |
| Other 4xx | `VibeFollowError` (generic) | No |
| Network / abort / timeout | `NetworkError` | Yes — exponential backoff |

## 6. Webhook payload spec — `WebhookEvent`

### Wire shape (server-side responsibility)

When the backend POSTs to a customer's webhook URL, the body is JSON matching the `WebhookEvent` union. The full HTTP request:

```http
POST <customer's webhook URL>
Content-Type: application/json
User-Agent: vibefollow-webhooks/<sdk-version>
X-VibeFollow-Signature: t=<unix_seconds>,v1=<hex_hmac>
X-VibeFollow-Event-Id: evt_<uuid>
X-VibeFollow-Event-Type: email.opened

{
  "type": "email.opened",
  "id": "evt_018f...",
  "created": 1778856000,
  "data": {
    "draftId": "drf_...",
    "projectId": "prj_...",
    "externalUserId": "usr_42",
    "messageId": "abc-postmark-id",
    "openedAt": "2026-05-15T14:00:00.000Z"
  }
}
```

### Signature scheme (Stripe-compatible)

- `t=<unix_seconds>` is the timestamp the backend signed at.
- `v1=<hex_hmac>` is HMAC-SHA256 of `"<t>.<rawBody>"` keyed by the project's webhook secret.
- The SDK verifies: timestamp within ±5 minutes (default tolerance, configurable) AND signature matches.

### SDK consumer ergonomics

```ts
import { VibeFollow } from '@vibefollow/sdk';

const vf = new VibeFollow({ apiKey: process.env.VIBEFOLLOW_API_KEY! });

// In your webhook handler:
const event = vf.webhooks.constructEvent(
  rawRequestBody,                                 // string or Buffer; MUST be the raw body, not JSON.parse(body)
  request.headers['x-vibefollow-signature'],
  process.env.VIBEFOLLOW_WEBHOOK_SECRET!,
);

// event is now a strongly-typed WebhookEvent. Discriminated by .type.
if (event.type === 'email.replied') {
  console.log(event.data.tone, event.data.replyBody);
}
```

### Backend dependencies (out of SDK scope, needed for end-to-end)

This SDK module is useless until the backend actually emits webhooks. Today the backend handles **inbound** webhooks from Postmark (`POSTMARK_INBOUND_*` env vars) but does not yet emit **outbound** webhooks to customers. Phase S1 of the SDK can ship without that, since `constructEvent` is pure verification. Outbound emission is a separate backend feature (`docs/outbound-webhooks.md` — to author).

## 7. `src/client.ts` — HttpClient

Responsibilities:
- Build the `fetch` request (URL, method, body, headers)
- Inject `Authorization`, `Content-Type`, `User-Agent: vibefollow-sdk/<SDK_VERSION>`, `Idempotency-Key: <auto-uuid-or-passed>`
- Per-request timeout via `AbortController`
- Retries on 429 / 5xx / network errors with exponential backoff + jitter
- Error envelope parsing → throw the right typed error subclass
- Idempotency-key generation (`crypto.randomUUID()` available in Node 20+, browser, Workers)

Retry policy:
- Default `maxRetries = 2` (so up to 3 total attempts)
- Backoff: `min(2^attempt * 200ms, 30000ms)` + jitter `Math.random() * 200ms`
- On 429: prefer `Retry-After` header if present (seconds), else default backoff
- Non-retryable errors (auth, validation, generic 4xx) throw immediately

Sketch:

```ts
import { SDK_VERSION } from './version.js';
import {
  AuthError, ValidationError, RateLimitError,
  ServerError, NetworkError, VibeFollowError,
} from './errors.js';

interface RequestOptions {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  idempotencyKey?: string;
}

export class HttpClient {
  constructor(
    private readonly opts: Required<Pick<VibeFollowOptions,
      'apiKey' | 'baseUrl' | 'timeoutMs' | 'maxRetries' | 'fetchImpl'>>,
  ) {}

  async request<T>(req: RequestOptions): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= this.opts.maxRetries; attempt++) {
      try {
        const res = await this.singleAttempt(req);
        if (res.ok) {
          return (await res.json()) as T;
        }
        // Non-OK — map to typed error
        const err = await this.mapErrorResponse(res);
        if (!this.isRetryable(err) || attempt === this.opts.maxRetries) {
          throw err;
        }
        lastErr = err;
      } catch (err) {
        if (!this.isRetryable(err) || attempt === this.opts.maxRetries) {
          throw err;
        }
        lastErr = err;
      }
      await this.backoff(attempt, lastErr);
    }
    // Unreachable, but TS needs it.
    throw lastErr ?? new NetworkError('Retry loop exited unexpectedly');
  }

  private async singleAttempt(req: RequestOptions): Promise<Response> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs);
    try {
      return await this.opts.fetchImpl(`${this.opts.baseUrl}${req.path}`, {
        method: req.method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.opts.apiKey}`,
          'User-Agent': `vibefollow-sdk/${SDK_VERSION}`,
          'Idempotency-Key': req.idempotencyKey ?? crypto.randomUUID(),
        },
        body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
        signal: ctrl.signal,
      });
    } catch (err) {
      // fetch rejections (DNS, abort, network) → NetworkError
      throw new NetworkError(
        err instanceof Error ? err.message : String(err),
        err,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async mapErrorResponse(res: Response): Promise<VibeFollowError> {
    let envelope: { errors?: Array<{ code: string; message: string; field?: string }> } = {};
    try { envelope = await res.json() as typeof envelope; } catch { /* non-JSON body */ }
    const first = envelope.errors?.[0];
    const msg = first?.message ?? `HTTP ${res.status}`;
    const code = first?.code;
    if (res.status === 401 || res.status === 403) return new AuthError(msg, res.status, code);
    if (res.status === 422) return new ValidationError(msg, first?.field, code);
    if (res.status === 429) {
      const retryAfterSec = Number(res.headers.get('retry-after')) || 1;
      return new RateLimitError(msg, retryAfterSec * 1000);
    }
    if (res.status >= 500) return new ServerError(msg, res.status);
    return new VibeFollowError(msg, res.status, code);
  }

  private isRetryable(err: unknown): boolean {
    return err instanceof NetworkError
        || err instanceof ServerError
        || err instanceof RateLimitError;
  }

  private async backoff(attempt: number, err: unknown): Promise<void> {
    const baseMs = err instanceof RateLimitError
      ? err.retryAfterMs
      : Math.min(2 ** attempt * 200, 30_000);
    const jitter = Math.random() * 200;
    await new Promise((resolve) => setTimeout(resolve, baseMs + jitter));
  }
}
```

## 8. `src/webhooks.ts` — HMAC verification

```ts
import { createHmac, timingSafeEqual } from 'node:crypto';
import { WebhookSignatureError } from './errors.js';
import type { WebhookEvent } from './types.js';

const DEFAULT_TOLERANCE_SECONDS = 300; // ±5 min, matches Stripe's default

export class Webhooks {
  constructEvent(
    rawBody: string | Buffer,
    signatureHeader: string | undefined | null,
    secret: string,
    options: { toleranceSeconds?: number } = {},
  ): WebhookEvent {
    if (!signatureHeader) {
      throw new WebhookSignatureError('Missing signature header');
    }
    if (!secret) {
      throw new WebhookSignatureError('Missing webhook secret');
    }

    const { timestamp, v1 } = parseSignatureHeader(signatureHeader);
    const tolerance = options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
    const nowSec = Math.floor(Date.now() / 1000);

    if (Math.abs(nowSec - timestamp) > tolerance) {
      throw new WebhookSignatureError(
        `Timestamp ${timestamp} outside tolerance window of ${tolerance}s`,
      );
    }

    const bodyString = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
    const expected = createHmac('sha256', secret)
      .update(`${timestamp}.${bodyString}`)
      .digest('hex');

    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(v1, 'hex');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new WebhookSignatureError('Signature mismatch');
    }

    return JSON.parse(bodyString) as WebhookEvent;
  }
}

function parseSignatureHeader(header: string): { timestamp: number; v1: string } {
  const parts = Object.fromEntries(
    header.split(',').map((p) => p.trim().split('=', 2) as [string, string]),
  );
  const t = Number(parts.t);
  const v1 = parts.v1;
  if (!Number.isFinite(t) || !v1) {
    throw new WebhookSignatureError(`Malformed signature header: ${header}`);
  }
  return { timestamp: t, v1 };
}
```

Edge-runtime note: `node:crypto` is available in Node 20+, Vercel Edge (after recent updates), and Cloudflare Workers via the `nodejs_compat` flag. If we need *pure* edge support later, swap to `globalThis.crypto.subtle.importKey + sign` (Web Crypto API). v1 ships with `node:crypto` for simplicity.

## 9. `src/resources/users.ts` — moved + minor edits

The existing `UsersAPI` class moves out of `index.ts` into its own file. The 9 lifecycle helpers stay verbatim. The internal call site changes from `this.parent.track(userId, eventName, props)` to taking an injected `HttpClient` reference (constructor injection rather than parent-class pattern).

```ts
import { HttpClient } from '../client.js';
import { STANDARD_EVENT_NAMES } from '../types.js';
import type { IdentifyTraits, EventProperties } from '../types.js';

export class UsersAPI {
  constructor(private readonly http: HttpClient) {}

  async identify(userId: string, traits: IdentifyTraits): Promise<void> {
    const { email, name, plan, signupDate, company, role, ...rest } = traits;
    await this.http.request({
      method: 'POST',
      path: '/api/v1/users',
      body: {
        external_user_id: userId,
        email,
        traits: { name, plan, signupDate, company, role, ...rest },
      },
    });
  }

  async signedUp(userId: string, properties?: { plan?: string; source?: string }) {
    await this.emit(userId, STANDARD_EVENT_NAMES[0], properties);
  }
  // … 8 more helpers, unchanged shape from the existing file

  private async emit(userId: string, name: string, properties?: EventProperties) {
    await this.http.request({
      method: 'POST',
      path: '/api/v1/events',
      body: { external_user_id: userId, name, properties: properties ?? {} },
    });
  }
}
```

## 10. `src/resources/events.ts` — track + batch

```ts
import { HttpClient } from '../client.js';
import type { EventProperties } from '../types.js';

export class EventsAPI {
  constructor(private readonly http: HttpClient) {}

  /**
   * Generic event tracking. Mirrors Segment/Mixpanel — reserved-name
   * routing is an API-side concern, not the SDK's.
   */
  async track(eventName: string, userId: string, properties?: EventProperties): Promise<void> {
    await this.http.request({
      method: 'POST',
      path: '/api/v1/events',
      body: { external_user_id: userId, name: eventName, properties: properties ?? {} },
    });
  }

  /**
   * In-memory buffer that flushes a batch in one POST. Useful for high-volume
   * clients that want to amortize HTTP overhead. Auto-flushes at N events or
   * T ms, or on explicit flush() / shutdown().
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

  track(eventName: string, userId: string, properties: EventProperties = {}): void {
    this.queue.push({ external_user_id: userId, name: eventName, properties });
    if (this.queue.length >= this.maxSize) {
      void this.flush();
    } else if (!this.timer) {
      this.timer = setTimeout(() => void this.flush(), this.maxAgeMs);
    }
  }

  async flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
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
```

API-side dependency: `POST /api/v1/events/batch` must accept `{ events: Array<{external_user_id, name, properties}> }`. If it doesn't exist yet, backend ticket required. Phase S1 can ship `batch()` against a stub that fans out to the existing single-event endpoint; flagged for backend follow-up.

## 11. `src/index.ts` — public surface

```ts
import { HttpClient } from './client.js';
import { UsersAPI } from './resources/users.js';
import { EventsAPI } from './resources/events.js';
import { Webhooks } from './webhooks.js';
import type { VibeFollowOptions } from './types.js';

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
} from './types.js';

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
```

## 12. Tests — minimum coverage

| File | What to test | New / moved |
| --- | --- | --- |
| `client.test.ts` | Successful 200, single retry on 503 then success, exhausts retries on 5xx, honors `Retry-After` on 429, throws `AuthError` on 401 immediately (no retry), throws `ValidationError` on 422 with field, throws `NetworkError` on `fetchImpl` reject, throws on AbortController timeout, idempotency key added to headers, custom key overrides auto-generated, telemetry `User-Agent` header present | NEW |
| `errors.test.ts` | `instanceof` chains work for each subclass; properties exposed (status, retryAfterMs, field) | NEW |
| `webhooks.test.ts` | Verifies happy-path signed payload; rejects malformed header; rejects future-timestamp outside tolerance; rejects stale timestamp; rejects modified body; rejects unknown algorithm version; tolerates extra whitespace in header | NEW |
| `users.test.ts` | All 9 lifecycle helpers emit canonical names from `STANDARD_EVENT_NAMES`; identify posts to `/api/v1/users` with right shape; explicit-userId propagates | MOVED (existing 178-line test file already covers this) |
| `events.test.ts` | `track()` posts to `/api/v1/events`; reserved names allowed at runtime; batch accumulates and flushes at maxSize; batch flushes at maxAgeMs; batch.flush() drains; flush on empty batch is a no-op | NEW |

Coverage gate: ≥85% lines on the SDK package, ≥75% branches. Configure in `vitest.config.ts` or `package.json` once published.

## 13. README.md — content outline

```
@vibefollow/sdk
================

Official TypeScript SDK for VibeFollow.

## Install
  npm install @vibefollow/sdk
  pnpm add @vibefollow/sdk
  yarn add @vibefollow/sdk

## Quickstart (30 seconds)
  import { VibeFollow } from '@vibefollow/sdk';
  const vf = new VibeFollow({ apiKey: process.env.VIBEFOLLOW_API_KEY! });
  await vf.users.identify('usr_42', { email: 'jane@acme.io' });
  await vf.users.signedUp('usr_42', { plan: 'pro' });

## Authentication
  - API keys: dashboard → Settings → Developers → API keys
  - Prefix sk_live_… (production) or sk_test_… (sandbox, future)
  - Pass as new VibeFollow({ apiKey })
  - HTTPS-only

## Lifecycle events (typed helpers)
  Full enumeration of the 9 standard event names with example signatures.

## Generic tracking
  vf.events.track(name, userId, properties) — escape hatch for custom events

## Batch tracking
  vf.events.batch() — high-volume clients
  Example with auto-flush, manual flush, shutdown semantics

## Webhooks
  - Signature header: X-VibeFollow-Signature: t=…,v1=…
  - constructEvent() example
  - Why raw body, not parsed JSON
  - Replay window (default ±5 min)

## Errors
  Table of error class → status → meaning + example try/catch

## Configuration
  baseUrl, timeoutMs, maxRetries, fetchImpl — when each is used

## Edge runtimes
  Works in Node 20+, Cloudflare Workers, Vercel Edge, Deno. Required Web APIs: fetch, AbortController, crypto.randomUUID.

## Versioning
  Semver. Major = breaking. CHANGELOG.md in this directory.

## License
  MIT
```

## 14. CI publish job — `.gitlab-ci.yml` additions

Two new jobs land alongside the existing pipeline.

### 14.1 `sdk-version-sync` (validate stage — catches drift before release)

```yaml
sdk-version-sync:
  stage: validate
  needs: [install]
  script:
    - PKG_VER=$(node -p "require('./packages/sdk/package.json').version")
    - SRC_VER=$(node -p "require('fs').readFileSync('./packages/sdk/src/version.ts','utf8').match(/SDK_VERSION = '(.+?)'/)[1]")
    - test "$PKG_VER" = "$SRC_VER" || (echo "Version mismatch: package.json=$PKG_VER, version.ts=$SRC_VER"; exit 1)
```

Fails the pipeline on every commit where `package.json` and `src/version.ts` disagree. Catches the forgot-to-bump-both-files mistake at PR time, not after a release lands in npm.

### 14.2 `publish-sdk` (deploy stage — triggered by tag)

```yaml
publish-sdk:
  stage: deploy
  needs: [install, sdk-version-sync]
  image: node:20-alpine
  before_script:
    - corepack enable
    - '[ -f /cache/node_modules.tar ] && tar xf /cache/node_modules.tar || true'
  script:
    - VERSION=$(node -p "require('./packages/sdk/package.json').version")
    - DIST_TAG=$(echo "$VERSION" | grep -q '-' && echo 'beta' || echo 'latest')
    - echo "Publishing @vibefollow/sdk@$VERSION as $DIST_TAG"
    - pnpm --filter @vibefollow/sdk test
    - pnpm --filter @vibefollow/sdk build
    - echo "//registry.npmjs.org/:_authToken=${NPM_TOKEN}" > ~/.npmrc
    - pnpm --filter @vibefollow/sdk publish --no-git-checks --access public --tag "$DIST_TAG"
  rules:
    - if: $CI_COMMIT_TAG =~ /^sdk-v[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$/
```

Triggered by tag pattern `sdk-v<semver>` — supports both release (`sdk-v1.2.0`) and prerelease (`sdk-v1.2.0-beta.1`). The `DIST_TAG` computation auto-selects `beta` for prerelease versions so they don't land on the default install path.

## 15. Versioning + release mechanics

### 15.1 Semver — what each digit means here

```
1.2.3
│ │ └─ patch — bugfix, docs, internal refactor with zero API change
│ └─── minor — new feature, backward-compatible (new helper, new event type, new optional config)
└───── major — breaking change (rare; we control both ends of the wire)
```

We start at **`1.0.0`**. Rationale: the API path itself is `/api/v1`, the SDK is the stable surface customers integrate against, and `0.x` signals "still iterating, don't pin" — the opposite of what we want.

### 15.2 Where the version lives (single source of truth, two places)

| File | Field | Used at |
| --- | --- | --- |
| `packages/sdk/package.json` | `"version": "1.0.0"` | npm publish manifest |
| `packages/sdk/src/version.ts` | `SDK_VERSION = '1.0.0'` | Flows into `User-Agent: vibefollow-sdk/1.0.0` header on every request |

Both must match. `sdk-version-sync` (§14.1) guards this at CI time.

### 15.3 Release ritual (six steps, ~5 min)

```bash
# 1. Bump version in BOTH files (must match)
#    packages/sdk/package.json   "version": "1.0.0" → "1.1.0"
#    packages/sdk/src/version.ts SDK_VERSION = '1.0.0' → '1.1.0'

# 2. Update changelog (manual; one entry per release, Keep-a-Changelog format)
#    packages/sdk/CHANGELOG.md — add ## [1.1.0] - 2026-05-22 section

# 3. Commit
git add packages/sdk/package.json packages/sdk/src/version.ts packages/sdk/CHANGELOG.md
git commit -m "chore(sdk): release v1.1.0"
git push origin main

# 4. Tag
git tag sdk-v1.1.0
git push origin sdk-v1.1.0

# 5. CI sees the tag → runs sdk-version-sync + publish-sdk → npm publishes
# 6. Verify
npm info @vibefollow/sdk version
```

### 15.4 Prerelease / beta dist-tags

For shaking out changes in real customer codebases before promoting to `latest`:

```bash
# Bump to 1.2.0-beta.1 in package.json + src/version.ts
git tag sdk-v1.2.0-beta.1
git push origin sdk-v1.2.0-beta.1
```

`publish-sdk` detects the `-` in the version and uses `--tag beta`. Customers install explicitly: `npm install @vibefollow/sdk@beta`. Regular `npm install @vibefollow/sdk` keeps pulling the last `latest`.

When the beta is stable, tag `sdk-v1.2.0` (no suffix) and that becomes `latest`.

### 15.5 CHANGELOG.md format (Keep-a-Changelog)

```markdown
## [1.2.0] - 2026-05-22

### Added
- `vf.users.companyUpgraded()` helper for the new `company_upgraded` event type.
- `timeoutMs` option on `VibeFollowOptions` (default 10000).

### Changed
- Retries now respect `Retry-After` in HTTP-date format, not just seconds.

### Fixed
- `webhooks.constructEvent` no longer throws on signature headers with extra whitespace around `,`.

### Deprecated
- `arm.users.signedUp` alias — use `vf.users.signedUp`. Removed in v2.0.0.
```

Section order: **Added → Changed → Deprecated → Removed → Fixed → Security.** Manual for v1; revisit `changesets` or `semantic-release` only if release cadence exceeds ~1/week.

### 15.6 Breaking change protocol

Major bumps should be rare. When unavoidable:

1. **Announce in a minor first** — ship the new API alongside the old, mark old `@deprecated` with a console warning. Minimum two minor releases (give customers a real window).
2. **Migration guide** — separate `packages/sdk/MIGRATION-v2.md`. Step-by-step before/after code samples.
3. **Publish the major** — `2.0.0`. Old version stays on npm with `legacy` dist-tag (`npm install @vibefollow/sdk@legacy`) for ~6 months minimum.
4. **Server-side log alerts** — bump the SDK-version threshold so 1.x clients trigger deprecation log entries in production.

### 15.7 Recovery from a bad release

If `1.2.3` is broken:

| Option | When | Command |
| --- | --- | --- |
| **A. Ship the fix in `1.2.4`** | Default. npm hates unpublishes. | normal release |
| **B. Deprecate** | When you want to warn installers without removing the version | `npm deprecate @vibefollow/sdk@1.2.3 "broken auth header — upgrade to 1.2.4"` |
| **C. Unpublish** | Last resort, only within 72h of publish | `npm unpublish @vibefollow/sdk@1.2.3 --force` (breaks `package-lock.json` in the wild — avoid) |

**Default to A.** B is acceptable. C is for true emergencies only.

### 15.8 Cadence rule

**No fixed schedule.** Ship when something needs releasing. Batch small fixes into a single weekly patch rather than three patches in a row — customers don't love noisy versions.

### 15.9 Initial release plan

1. Land Phase S1 (§17 DoD complete)
2. Tag `sdk-v1.0.0`
3. CI publishes
4. Smoke test in a scratch app
5. Tag `sdk-v1.0.1` for the first-day bugs found
6. Iterate based on real customer usage

## 16. Internal-caller migration

Search the monorepo for `@ai-revenue-manager/sdk` consumers and update to `@vibefollow/sdk`:

```bash
grep -rln '@ai-revenue-manager/sdk' --exclude-dir=node_modules --exclude-dir=dist
```

If none today, the rename is free. If any, replace in-place; the import names (`AIFollowups` → `VibeFollow`) require a deprecation-aliased export for one minor version:

```ts
// src/index.ts — temporary back-compat (remove in v2.0.0)
/** @deprecated Use VibeFollow. Will be removed in v2. */
export { VibeFollow as AIFollowups } from './index.js';
```

## 17. Acceptance criteria

### Phase S1 — DoD

- [x] All files in §1 layout exist with their content
- [x] `pnpm --filter @vibefollow/sdk test` passes with all tests in §12
- [x] `pnpm --filter @vibefollow/sdk build` produces a clean `dist/` with `.d.ts` files
- [x] `pnpm --filter @vibefollow/sdk lint` and `check-types` both pass
- [x] README.md present per §13 outline
- [x] `package.json` renamed per §2; `version: "1.0.0"`; `private` flag removed
- [x] At least 1 internal monorepo consumer (or none) updated to new package name
- [x] No regression in the rest of the monorepo: `turbo build && turbo test` passes

### Phase S2 — DoD (separate commit after S1 is green)

- [x] `batch()` accumulates and flushes per §10
- [x] User-Agent + Idempotency-Key headers verified in `client.test.ts`
- [x] Telemetry headers visible in real api request logs

### Phase S3 — DoD (publish) — Shipped 2026-05-17

- [x] `vibefollow` npm org exists with operator's 2FA enabled
- [x] `NPM_TOKEN` already in GitLab CI variables (Protected + Masked) — done 2026-05-15
- [x] `.gitlab-ci.yml` has the `publish-sdk` job per §14
- [x] First tag `sdk-v1.0.0` pushed; CI runs green; `@vibefollow/sdk` resolves on npm
- [x] Smoke test: `mkdir /tmp/vf-smoke && cd /tmp/vf-smoke && npm init -y && npm install @vibefollow/sdk && node -e "console.log(require('@vibefollow/sdk'))"` succeeds

> **Status note (2026-05-17):** `@vibefollow/sdk@1.0.0` published to npm at 16:02 UTC via GitLab CI tag `sdk-v1.0.0` (job 14408204407, success). Public on npm, real-install smoke verified. All 53 unit tests pass; build, lint, typecheck green. Maintainer `crmdeal <konstantin@crm.deal>`; fileCount=35, unpacked 62 KB. Follow-on metadata fixes tracked in §20.

## 18. Risks + edge cases

| Risk | Mitigation |
| --- | --- |
| Backend `/api/v1/events/batch` endpoint doesn't exist yet | Phase S1 ships `batch()` against the single-event endpoint by fanning out N requests; switch to true batch when backend ships. Backend ticket flagged. |
| Outbound webhook emission infrastructure not yet built | `webhooks.constructEvent()` is pure verification — works the day the backend starts emitting. Phase S1 ships ahead of backend; backend ticket flagged. |
| `node:crypto` not available on pure-edge runtimes | v1 documents "Node + Workers-with-nodejs_compat + Vercel Edge" support. Pure Deno-no-node / pure-browser usage of `webhooks` is unsupported until v2 swaps to `crypto.subtle`. |
| Customer doesn't pass `Idempotency-Key` and retries cause duplicate events | SDK auto-generates a UUID per `request()` call. Caller can override. Server should treat the key as a 24h dedupe window. |
| `Retry-After` header is in HTTP-date format, not seconds | Spec allows both. v1 supports seconds only. Add HTTP-date parsing in v1.1 if a real provider serves dates. |
| `crypto.randomUUID()` not on older Node | Min Node 20 in `engines` field; older versions throw a clear error at import. |
| `STANDARD_EVENT_NAMES` drifts between SDK and backend | Backend's `STANDARD_EVENT_NAMES` is the source of truth; SDK copy is committed alongside. CI step in `validate` stage: `diff <(node -p "require('@ai-revenue-manager/shared').STANDARD_EVENT_NAMES.join('\n')") <(node -p "require('@vibefollow/sdk').STANDARD_EVENT_NAMES.join('\n')")` — fails build on mismatch. |

## 19. Post-publish follow-on work

The npm publish has shipped (see §17 Phase S3 status note). Remaining work, in priority order:

1. **Backend follow-up tickets** (separate work, not blocked by SDK):
   - `POST /api/v1/events/batch` — accept array of events, validate each, fan to existing single-event handler in a transaction
   - Outbound webhook emission service — **in flight in parallel** as Phase Dev2 of the developers-page plan: `WebhookEndpoint` + `WebhookEventDelivery` Prisma models, delivery worker that listens on `Draft.status` flips and Postmark inbound webhook ingest, signs + posts to configured customer URLs, retries with backoff. The SDK's `webhooks.constructEvent()` verification side already ships in 1.0.0 — customer-side ready, server-side emission half-done.
   - Webhook URL configuration in dashboard — part of the same Phase Dev2 above
   - API key prefix scheme — DB migration to add `keyPrefix` column on the API keys table; `sk_live_` / `sk_test_` generated alongside the underlying UUID

2. **Documentation site** — `docs.vibefollow.com` is being built in parallel as a Mintlify static site; see the separate plan `docs/vibefollow-docs-site-implementation.md`. Quickstart will reference `@vibefollow/sdk`; every endpoint reference page gets a `TypeScript (SDK)` tab. The SDK README's `homepage` field already points at `docs.vibefollow.com/sdk` in anticipation (the 1.0.1 fix in §20 corrects the URL once the site is live).

3. **Python SDK** — only when a customer asks. Same shape, hand-rolled, ~300 lines. New repo `vibefollow-python`.

## 20. Post-launch: 1.0.1 metadata fix

`1.0.0` shipped clean code but a few package-metadata details slipped through review. Queued for a `1.0.1` patch (not yet shipped):

| # | Field | Current (1.0.0) | Corrected (1.0.1) | Rationale |
| --- | --- | --- | --- | --- |
| 1 | `package.json` `description` | "Official TypeScript SDK for **VibeFollow** — …" | "Official TypeScript SDK for **Vibefollow** — …" | Public brand prose is `Vibefollow` (lowercase `f`); only the SDK class identifier `VibeFollow` keeps the camel-case capital `F`. |
| 2 | `package.json` `homepage` | `https://docs.vibefollow.com/sdk` (broken — site not yet deployed) | `https://vibefollow.com` | Avoid a dead link on npm until the docs site ships. Re-point to `docs.vibefollow.com/sdk` in a subsequent patch once the Mintlify site is live. |
| 3 | `package.json` `bugs.url` | (missing) | `mailto:support@vibefollow.com` | npm shows a "Report a bug" link on the package page; pointing at support email is correct until a public issue tracker exists. |
| 4 | `README.md` prose casing | All "VibeFollow" in marketing copy | "Vibefollow" in marketing copy; code blocks and class identifier stay `VibeFollow` | Same brand-vs-identifier distinction as #1. Applies to headings, intro paragraph, and inline brand mentions — not to `import { VibeFollow } from '@vibefollow/sdk'` or any other code. |

Release flow: bump `package.json` to `1.0.1`, bump `src/version.ts` to `'1.0.1'`, apply the four edits above, add a Keep-a-Changelog `## [1.0.1] - <date>` entry under **Fixed**, tag `sdk-v1.0.1`, let CI publish. No code-path changes, no test changes expected.

## 21. Post-1.0.1 release line

### 21.1 1.0.2 — homepage repoint (planned 2026-05-18)

- Repoint `package.json.homepage` from `https://vibefollow.com` (marketing) to `https://docs.vibefollow.com/sdk/overview` now that the docs site is live
- `bugs.url` stays at `https://vibefollow.com` for this release; flips to `mailto:support@vibefollow.com` in 1.0.3 once the Google Workspace group is provisioned

### 21.2 1.0.3 — bugs.url email (blocked on support@ provisioning)

- Flip `bugs.url` to `mailto:support@vibefollow.com` once the Google Workspace group is live and accepting mail

End of plan.
