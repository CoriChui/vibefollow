/**
 * stripe-connection-client — REST client for the Stripe connection and
 * backfill endpoints.
 *
 * Mirrors imports-client's envelope + makeHeaders + error handling
 * conventions exactly.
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

// ─── Wire types ───────────────────────────────────────────────────────────────

export interface StripeConnectionStatus {
  connected: true;
  stripeAccountId: string;
  lastBackfillAt: string | null;
  status: string;
}

export interface StripeNotConnected {
  connected: false;
}

export type StripeConnectionResult = StripeConnectionStatus | StripeNotConnected;

export interface StripeConnectResponse {
  stripeAccountId: string;
  status: string;
}

export interface StripeBackfillResponse {
  jobId: string;
  status: string;
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

interface Envelope<T> {
  data: T;
}

interface ApiErrors {
  errors: Array<{ code: string; message: string; field?: string }>;
}

function makeHeaders(): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

async function readErrorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as ApiErrors;
    if (body.errors && body.errors.length > 0) return body.errors[0].message;
  } catch {
    // fall through
  }
  return `HTTP ${res.status}`;
}

// ─── Public API ───────────────────────────────────────────────────────────────

export async function connectStripe(
  projectId: string,
  restrictedKey: string,
): Promise<StripeConnectResponse> {
  const res = await fetch(`${API_URL}/projects/${projectId}/stripe-connection`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify({ restrictedKey }),
  });
  if (!res.ok) throw new Error(await readErrorMessage(res));
  const body = (await res.json()) as Envelope<StripeConnectResponse>;
  return body.data;
}

export async function getStripeConnection(projectId: string): Promise<StripeConnectionResult> {
  const res = await fetch(`${API_URL}/projects/${projectId}/stripe-connection`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  if (!res.ok) throw new Error(await readErrorMessage(res));
  const body = (await res.json()) as Envelope<StripeConnectionResult>;
  return body.data;
}

export async function disconnectStripe(projectId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/stripe-connection`, {
    method: 'DELETE',
    credentials: 'include',
    headers: makeHeaders(),
  });
  if (!res.ok && res.status !== 204) {
    throw new Error(await readErrorMessage(res));
  }
}

export async function startStripeBackfill(
  projectId: string,
  backfillMonths?: number | null,
): Promise<StripeBackfillResponse> {
  const payload: Record<string, number | null> = {};
  if (backfillMonths !== undefined) {
    payload.backfillMonths = backfillMonths;
  }
  const res = await fetch(`${API_URL}/projects/${projectId}/stripe-import/backfill`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await readErrorMessage(res));
  const body = (await res.json()) as Envelope<StripeBackfillResponse>;
  return body.data;
}
