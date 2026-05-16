/**
 * Thin client over `/api/projects/:projectId/api-keys`.
 *
 * Mirrors the existing pattern used in `onboarding-client.ts` /
 * `email-domain-client.ts`: JWT bearer pulled from localStorage (`arm.token`),
 * `credentials: 'include'`, `{ data }` envelope on success and
 * `{ errors: [{ message }] }` envelope on failure. Consumed by the
 * Settings → Developers section. The onboarding-client.ts API-key
 * helpers (`createApiKey`, `listApiKeys`) cover the onboarding-step-4
 * auto-issue path and stay independent.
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

/**
 * Returned exactly once when a key is issued — `plaintext` is never available
 * again after the response is consumed.
 */
export interface IssuedApiKey {
  id: string;
  plaintext: string;
  last4: string;
  name: string;
  keyType: 'ingest' | 'mcp';
  scopes: string[];
  createdAt: string;
  status: 'active' | 'revoked';
}

/** Row shape returned by `GET /projects/:id/api-keys`. */
export interface ApiKeyListItem {
  id: string;
  name: string;
  last4: string;
  keyType: 'ingest' | 'mcp';
  scopes: string[];
  status: 'active' | 'revoked';
  lastUsedAt: string | null;
  createdAt: string;
  revokedAt: string | null;
}

// ── Endpoints ────────────────────────────────────────────────────────────────

/** GET /api/projects/:projectId/api-keys */
export async function listApiKeys(projectId: string): Promise<ApiKeyListItem[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/api-keys`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleEnvelope<ApiKeyListItem[]>(res);
}

/**
 * POST /api/projects/:projectId/api-keys — body `{ name }` (1–64 chars).
 * The plaintext field on the response is the ONLY chance to show the secret.
 */
export async function issueApiKey(
  projectId: string,
  body: { name: string },
): Promise<IssuedApiKey> {
  const res = await fetch(`${API_URL}/projects/${projectId}/api-keys`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(body),
  });
  return handleEnvelope<IssuedApiKey>(res);
}

/** DELETE /api/projects/:projectId/api-keys/:id — returns 204 on success. */
export async function revokeApiKey(projectId: string, keyId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/api-keys/${keyId}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: makeHeaders(),
  });
  await handleNoContent(res);
}

// ── Helpers used by panels ───────────────────────────────────────────────────

/**
 * UI-only synthesis of the canonical `sk_live_•••• <last4>` display form.
 * Backend does not yet store a `keyPrefix` column — this is cosmetic only.
 * Copy-to-clipboard on the masked value is intentionally non-functional;
 * the real plaintext is only available in the reveal dialog.
 */
export function maskedKeyDisplay(last4: string): string {
  return `sk_live_••••${last4}`;
}
