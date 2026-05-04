import { parseWebEnv } from './env';

export function getApiUrl(): string {
  try {
    return parseWebEnv(import.meta.env).VITE_API_URL;
  } catch {
    const raw = (import.meta.env as Record<string, string | undefined>).VITE_API_URL;
    return raw ?? '';
  }
}

const API_URL = getApiUrl();

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ChatSession {
  id: string;
  projectId: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ApiEnvelope<T> {
  data: T;
}

interface ApiErrors {
  errors: Array<{ code: string; message: string; field?: string }>;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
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

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return undefined as T;
  }

  return (body as ApiEnvelope<T>).data;
}

// ─── Chat session helpers ──────────────────────────────────────────────────────

/** Create a new chat session for the given project. */
export async function createSession(
  projectId: string,
): Promise<{ id: string; projectId: string; title: string | null }> {
  return request<{ id: string; projectId: string; title: string | null }>(`/chat/sessions`, {
    method: 'POST',
    body: JSON.stringify({ projectId }),
  });
}

/**
 * Post a confirmation token to approve a pending action.
 */
export async function postConfirmation(sessionId: string, token: string): Promise<void> {
  await request<{ confirmed: true; tokenSignedAt: string }>(
    `/chat/sessions/${encodeURIComponent(sessionId)}/confirmations`,
    {
      method: 'POST',
      body: JSON.stringify({ token }),
    },
  );
}

/**
 * Get the most recent active session for the given project.
 * Returns null if none exists.
 */
export async function getActiveSession(
  projectId: string,
): Promise<{ id: string; projectId: string; title: string | null } | null> {
  try {
    return await request<{ id: string; projectId: string; title: string | null }>(
      `/chat/sessions/active?projectId=${encodeURIComponent(projectId)}`,
    );
  } catch {
    return null;
  }
}
