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
      throw new Error(errBody.errors[0].message);
    }
    throw new Error(`HTTP ${res.status}`);
  }

  const body = (await res.json()) as ApiEnvelope<T>;
  return body.data;
}

/** Extracted product facts from the auto-import endpoint */
export interface ProductFacts {
  product_name: string;
  value_prop: string;
  tariffs: string;
  features: string;
}

/** Auto-import product facts from a homepage URL */
export async function autoImportProductFacts(
  projectId: string,
  homepageUrl: string,
): Promise<ProductFacts> {
  const res = await fetch(`${API_URL}/projects/${projectId}/onboarding/auto-import`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify({ url: homepageUrl }),
  });
  return handleResponse<ProductFacts>(res);
}

/** Confirm / save product facts */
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
  createdAt: string;
}

/** Add a knowledge-base source */
export async function addKbSource(projectId: string, url: string): Promise<KbSource> {
  const res = await fetch(`${API_URL}/projects/${projectId}/knowledge-base/sources`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify({ url }),
  });
  return handleResponse<KbSource>(res);
}

/** KeyAction shape */
export interface KeyAction {
  id: string;
  projectId: string;
  eventName: string;
  weight: number;
  description: string | null;
  createdAt: string;
}

/** Create a KeyAction */
export async function createKeyAction(
  projectId: string,
  dto: { eventName: string; weight: number; description?: string },
): Promise<KeyAction> {
  const res = await fetch(`${API_URL}/projects/${projectId}/key-actions`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(dto),
  });
  return handleResponse<KeyAction>(res);
}

/** API key shape — token is only present in the create response */
export interface ApiKey {
  id: string;
  projectId: string;
  name: string;
  prefix: string;
  token?: string;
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
