/**
 * Thin client over `/api/projects/:projectId/webhook-endpoints`.
 *
 * Mirrors the layout of `api-keys-client.ts`: JWT bearer pulled from
 * localStorage (`arm.token`), `credentials: 'include'`, `{ data }` envelope on
 * success, and `{ errors: [{ message }] }` envelope on failure. Consumed by the
 * Settings → Developers webhooks panel and its deliveries drawer.
 *
 * Type shapes track the backend service's return types (see
 * `services/api/src/modules/webhooks/webhook-endpoint.service.ts`):
 *
 *   • list/update return `WebhookEndpointPublic` (no `signingSecret` field)
 *   • create returns `WebhookEndpointWithSecret` — `signingSecret` is plaintext
 *     and visible exactly once
 *   • deliveries are raw `WebhookEventDelivery` rows with Prisma dates serialised
 *     as ISO strings
 */
import { parseWebEnv } from './env';

function getApiUrl(): string {
  try {
    return parseWebEnv(import.meta.env).VITE_API_URL;
  } catch {
    const raw = (import.meta.env as Record<string, string | undefined>).VITE_API_URL;
    return raw ?? '';
  }
}

const API_URL = getApiUrl();
const TOKEN_KEY = 'arm.token';

interface ApiErrors {
  errors: Array<{ code: string; message: string; field?: string }>;
}

interface ApiEnvelope<T> {
  data: T;
}

interface PaginatedEnvelope<T> {
  data: T;
  meta: { pagination: { total: number; limit: number } };
}

function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

function makeHeaders(): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const token = getToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

async function handleEnvelope<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new Error(`HTTP ${res.status}`);
    }
    const errBody = body as ApiErrors;
    if (errBody?.errors?.length) {
      throw new Error(errBody.errors[0].message);
    }
    throw new Error(`HTTP ${res.status}`);
  }
  const body = (await res.json()) as ApiEnvelope<T>;
  return body.data;
}

async function handlePaginated<T>(res: Response): Promise<PaginatedEnvelope<T>> {
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new Error(`HTTP ${res.status}`);
    }
    const errBody = body as ApiErrors;
    if (errBody?.errors?.length) {
      throw new Error(errBody.errors[0].message);
    }
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as PaginatedEnvelope<T>;
}

async function handleNoContent(res: Response): Promise<void> {
  if (res.ok) return;
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new Error(`HTTP ${res.status}`);
  }
  const errBody = body as ApiErrors;
  if (errBody?.errors?.length) {
    throw new Error(errBody.errors[0].message);
  }
  throw new Error(`HTTP ${res.status}`);
}

// ── Types ────────────────────────────────────────────────────────────────────

export type WebhookEndpointStatus = 'active' | 'disabled';

export type WebhookDeliveryStatus = 'pending' | 'in_flight' | 'delivered' | 'failed';

/**
 * Row shape returned by `GET /webhook-endpoints` and `PATCH /webhook-endpoints/:id`.
 * The `signingSecret` column is stripped server-side — it is never re-readable
 * after the initial create.
 */
export interface WebhookEndpointListItem {
  id: string;
  projectId: string;
  url: string;
  /** Empty array means "subscribe to all supported event types". */
  events: string[];
  status: WebhookEndpointStatus;
  createdAt: string;
  updatedAt: string;
  disabledAt: string | null;
}

/**
 * Returned exactly once when an endpoint is issued. `signingSecret` is the
 * plaintext HMAC secret — display it once, never persist it client-side.
 */
export interface IssuedWebhookEndpoint extends WebhookEndpointListItem {
  signingSecret: string;
}

/**
 * Single delivery attempt-cycle row. `payload` is the JSON event body the
 * worker sent (or would send). `responseStatus` / `responseBody` are populated
 * after the first dispatch attempt.
 */
export interface WebhookDelivery {
  id: string;
  endpointId: string;
  eventType: string;
  payload: Record<string, unknown>;
  status: WebhookDeliveryStatus;
  responseStatus: number | null;
  responseBody: string | null;
  attempts: number;
  nextRetryAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ListDeliveriesResponse {
  deliveries: WebhookDelivery[];
  meta: { pagination: { total: number; limit: number } };
}

export interface CreateWebhookEndpointBody {
  url: string;
  /** Empty array (or omitted) subscribes to every supported event type. */
  events: string[];
}

export interface UpdateWebhookEndpointBody {
  url?: string;
  events?: string[];
  status?: WebhookEndpointStatus;
}

export interface ListDeliveriesOptions {
  limit?: number;
  /** ISO 8601 — rows with `createdAt < before` are returned. */
  before?: string;
}

// ── Endpoints ────────────────────────────────────────────────────────────────

/** GET /api/projects/:projectId/webhook-endpoints */
export async function listWebhookEndpoints(projectId: string): Promise<WebhookEndpointListItem[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/webhook-endpoints`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleEnvelope<WebhookEndpointListItem[]>(res);
}

/**
 * POST /api/projects/:projectId/webhook-endpoints — `{ url, events }`.
 * The `signingSecret` field on the response is the ONLY chance to capture the
 * plaintext HMAC secret. Subsequent reads omit it entirely.
 */
export async function createWebhookEndpoint(
  projectId: string,
  body: CreateWebhookEndpointBody,
): Promise<IssuedWebhookEndpoint> {
  const res = await fetch(`${API_URL}/projects/${projectId}/webhook-endpoints`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(body),
  });
  return handleEnvelope<IssuedWebhookEndpoint>(res);
}

/** PATCH /api/projects/:projectId/webhook-endpoints/:endpointId */
export async function updateWebhookEndpoint(
  projectId: string,
  endpointId: string,
  body: UpdateWebhookEndpointBody,
): Promise<WebhookEndpointListItem> {
  const res = await fetch(`${API_URL}/projects/${projectId}/webhook-endpoints/${endpointId}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(body),
  });
  return handleEnvelope<WebhookEndpointListItem>(res);
}

/** DELETE /api/projects/:projectId/webhook-endpoints/:endpointId — 204 on success. */
export async function deleteWebhookEndpoint(projectId: string, endpointId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/webhook-endpoints/${endpointId}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: makeHeaders(),
  });
  await handleNoContent(res);
}

/**
 * GET /api/projects/:projectId/webhook-endpoints/:endpointId/deliveries
 * Cursor-paginated; newest first. `before` is an ISO 8601 cursor — pass the
 * last row's `createdAt` to fetch the next page.
 */
export async function listWebhookDeliveries(
  projectId: string,
  endpointId: string,
  opts: ListDeliveriesOptions = {},
): Promise<ListDeliveriesResponse> {
  const params = new URLSearchParams();
  if (typeof opts.limit === 'number') {
    params.set('limit', String(opts.limit));
  }
  if (opts.before) {
    params.set('before', opts.before);
  }
  const qs = params.toString();
  const url = `${API_URL}/projects/${projectId}/webhook-endpoints/${endpointId}/deliveries${
    qs ? `?${qs}` : ''
  }`;
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  const envelope = await handlePaginated<WebhookDelivery[]>(res);
  return { deliveries: envelope.data, meta: envelope.meta };
}

/**
 * POST /api/projects/:projectId/webhook-endpoints/:endpointId/deliveries/:deliveryId/redeliver
 *
 * Re-queues a failed delivery. Backend rejects with 409 if the row is not in
 * `failed` state — callers should hide the redeliver action for non-failed
 * rows.
 */
export async function redeliverWebhook(
  projectId: string,
  endpointId: string,
  deliveryId: string,
): Promise<void> {
  const res = await fetch(
    `${API_URL}/projects/${projectId}/webhook-endpoints/${endpointId}/deliveries/${deliveryId}/redeliver`,
    {
      method: 'POST',
      credentials: 'include',
      headers: makeHeaders(),
    },
  );
  // Backend returns 202 + `{ data: { status: 'pending' } }`. We only need to
  // know success/failure here — the drawer optimistically flips the row to
  // 'pending' before the response lands and re-fetches on the next poll tick.
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new Error(`HTTP ${res.status}`);
    }
    const errBody = body as ApiErrors;
    if (errBody?.errors?.length) {
      throw new Error(errBody.errors[0].message);
    }
    throw new Error(`HTTP ${res.status}`);
  }
}

// ── Helpers used by panels ───────────────────────────────────────────────────

/** Canonical list of event types the SDK currently emits. Mirrors backend `SUPPORTED_EVENT_TYPES`. */
export const SUPPORTED_WEBHOOK_EVENT_TYPES = [
  'email.opened',
  'email.clicked',
  'email.bounced',
  'email.replied',
  'email.unsubscribed',
] as const;

export type SupportedWebhookEventType = (typeof SUPPORTED_WEBHOOK_EVENT_TYPES)[number];
