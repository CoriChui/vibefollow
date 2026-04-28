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

interface ApiErrors {
  errors: Array<{ code: string; message: string; field?: string }>;
}

export interface UnsubscribeResult {
  ok: boolean;
  suppressed: boolean;
  email: string;
}

/**
 * POST /api/unsubscribe/:token
 *
 * Public endpoint — no Authorization header is included.
 * Returns the confirmation payload from the backend directly (not wrapped in a data envelope).
 */
export async function submitUnsubscribe(token: string): Promise<UnsubscribeResult> {
  const res = await fetch(`${API_URL}/unsubscribe/${token}`, {
    method: 'POST',
    credentials: 'include',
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

  return res.json() as Promise<UnsubscribeResult>;
}
