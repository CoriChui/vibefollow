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

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new Error(`HTTP ${res.status}`);
    }
    const errBody = body as ApiErrors;
    if (errBody?.errors?.length) {
      // Surface ALL validation errors so callers don't see a single misleading "first" message.
      // Format: "field: message" joined by "; ".
      const message = errBody.errors
        .map((e) => (e.field ? `${e.field}: ${e.message}` : e.message))
        .join('; ');
      throw new Error(message);
    }
    throw new Error(`HTTP ${res.status}`);
  }

  const body = (await res.json()) as ApiEnvelope<T>;
  return body.data;
}

/** Single tariff (matches services/api UpdateProductFactsDto.TariffDto) */
export interface TariffSummary {
  name: string;
  price?: string;
  summary: string;
}

/** Single feature (matches services/api UpdateProductFactsDto.FeatureDto) */
export interface FeatureSummary {
  name: string;
  summary: string;
}

/** Extracted product facts. Canonical shape mirrors the api DTO (snake_case + arrays). */
export interface ProductFacts {
  product_name: string;
  value_prop: string;
  tariffs: TariffSummary[];
  features: FeatureSummary[];
}

export type ImportStatus = {
  status: 'none' | 'queued' | 'running' | 'ready' | 'failed';
  errorMessage?: string;
};

/** Kick off the async site import. Returns immediately (202). */
export async function startAutoImport(
  projectId: string,
  homepageUrl: string,
): Promise<{ status: string }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/onboarding/auto-import`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify({ homepageUrl }),
  });
  return handleResponse<{ status: string }>(res);
}

/** Poll the import job's status for the reveal progress surface. */
export async function fetchImportStatus(projectId: string): Promise<ImportStatus> {
  const res = await fetch(`${API_URL}/projects/${projectId}/onboarding/import-status`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<ImportStatus>(res);
}

/** Read persisted product facts for an existing project.
 *  Endpoint: GET /api/projects/:id/onboarding/product-facts
 *  Returns null on 404 (no facts persisted yet — caller should fall back
 *  to an empty form). Used by onboarding step 2 to hydrate from the
 *  database when localStorage scratch state is empty (e.g. founder
 *  cleared storage or returned on a different device after auto-import).
 */
export async function fetchProductFacts(projectId: string): Promise<ProductFacts | null> {
  const res = await fetch(`${API_URL}/projects/${projectId}/onboarding/product-facts`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  if (res.status === 404) return null;
  return handleResponse<ProductFacts>(res);
}

/** Confirm / save product facts.
 *  Endpoint: PATCH /api/projects/:id/onboarding/product-facts
 *  Body matches UpdateProductFactsDto (snake_case + arrays). */
export async function saveProductFacts(
  projectId: string,
  facts: ProductFacts,
): Promise<ProductFacts> {
  const res = await fetch(`${API_URL}/projects/${projectId}/onboarding/product-facts`, {
    method: 'PATCH',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(facts),
  });
  return handleResponse<ProductFacts>(res);
}

/** Knowledge-base source */
export interface KbSource {
  id: string;
  projectId: string;
  url: string;
  status: string;
  createdAt: string;
}

/** Add a knowledge-base source by URL.
 *  Endpoint: POST /api/projects/:id/knowledge/sources/url (NOT /knowledge-base/sources). */
export async function addKbSource(projectId: string, url: string): Promise<KbSource> {
  const res = await fetch(`${API_URL}/projects/${projectId}/knowledge/sources/url`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify({ url }),
  });
  return handleResponse<KbSource>(res);
}

/** KeyAction shape (server-side) */
export interface KeyAction {
  id: string;
  projectId: string;
  name: string;
  eventNames: string[];
  weight: number;
  requiredCount: number;
  isConversion: boolean;
  position: number;
  createdAt: string;
  /**
   * R36: most recent `occurredAt` across every Event matching this
   * KeyAction's eventNames, or null when the backend has never fired one.
   * Drives the Active / Inactive indicator in Settings → Events.
   */
  lastSeenAt?: string | null;
}

/** List existing KeyActions for a project. Used by step 4 to pre-populate the
 *  form when the founder navigates back through onboarding.
 *  Endpoint: GET /api/projects/:id/key-actions */
export async function listKeyActions(projectId: string): Promise<KeyAction[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/key-actions`, {
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<KeyAction[]>(res);
}

/** Create a KeyAction.
 *  Endpoint: POST /api/projects/:id/key-actions
 *  Body matches CreateKeyActionDto: { name, eventNames[], weight?, requiredCount?, isConversion? }. */
export async function createKeyAction(
  projectId: string,
  dto: {
    name: string;
    eventNames: string[];
    weight?: number;
    requiredCount?: number;
    isConversion?: boolean;
  },
): Promise<KeyAction> {
  const res = await fetch(`${API_URL}/projects/${projectId}/key-actions`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(dto),
  });
  return handleResponse<KeyAction>(res);
}

/** Patch fields on an existing KeyAction. eventNames is intentionally not in
 *  the DTO surface used by Settings — changing event names breaks the contract
 *  with the customer's backend POSTing events under those names. To rename an
 *  event, founders should delete + re-add. */
export async function updateKeyAction(
  projectId: string,
  id: string,
  dto: {
    weight?: number;
    requiredCount?: number;
    isConversion?: boolean;
  },
): Promise<KeyAction> {
  const res = await fetch(`${API_URL}/projects/${projectId}/key-actions/${id}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(dto),
  });
  return handleResponse<KeyAction>(res);
}

/** Delete a KeyAction. Endpoint returns 204 No Content. */
export async function deleteKeyAction(projectId: string, id: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/key-actions/${id}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: makeHeaders(),
  });
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new Error(`HTTP ${res.status}`);
    }
    const errBody = body as { errors?: Array<{ message: string }> };
    if (errBody?.errors?.length) {
      throw new Error(errBody.errors[0].message);
    }
    throw new Error(`HTTP ${res.status}`);
  }
}

// ── Suggest key actions ────────────────────────────────────────────────────────

/** A single AI-suggested key action */
export interface KeyActionSuggestion {
  name: string;
  weight: number;
  isConversion: boolean;
}

/**
 * Ask the AI to suggest 4–5 key actions for a project based on its product
 * facts and KB chunks. Returns fallback defaults when the project has no
 * product facts and no KB content.
 *
 * Endpoint: POST /api/projects/:id/onboarding/suggest-key-actions
 */
export async function suggestKeyActions(
  projectId: string,
): Promise<{ suggestions: KeyActionSuggestion[]; source: 'claude' | 'fallback-default' }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/onboarding/suggest-key-actions`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<{
    suggestions: KeyActionSuggestion[];
    source: 'claude' | 'fallback-default';
  }>(res);
}

/** API key shape — token is only present in the create response */
export interface ApiKey {
  id: string;
  projectId: string;
  name: string;
  prefix: string;
  plaintext?: string;
  last4: string;
  status: string;
  createdAt: string;
}

/** Issue a new API key */
export async function createApiKey(projectId: string, name: string): Promise<ApiKey> {
  const res = await fetch(`${API_URL}/projects/${projectId}/api-keys`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify({ name }),
  });
  return handleResponse<ApiKey>(res);
}

/** Row shape returned by `GET /projects/:id/api-keys` (covers both ingest + mcp keys). */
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

/** List API keys for a project. Caller filters by `keyType` as needed. */
export async function listApiKeys(projectId: string): Promise<ApiKeyListItem[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/api-keys`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<ApiKeyListItem[]>(res);
}

/** Revoke an API key (status flips to `revoked`; not deleted). */
export async function revokeApiKey(projectId: string, keyId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/api-keys/${keyId}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: makeHeaders(),
  });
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
