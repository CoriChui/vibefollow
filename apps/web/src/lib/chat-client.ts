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

/** Create a new chat session for the given project.
 *  The api wraps its responses as `{ data: { session: {...} } }`, and the
 *  shared `request()` helper only unwraps the outer `.data`, so we unwrap
 *  the inner `session` field here. Without this, callers received
 *  `{ session: {...} }` and `session.id` resolved to `undefined`, which
 *  silently broke the send flow. */
export async function createSession(
  projectId: string,
): Promise<{ id: string; projectId: string; title: string | null }> {
  const wrapped = await request<{
    session: { id: string; projectId: string; title: string | null };
  }>(`/chat/sessions`, {
    method: 'POST',
    body: JSON.stringify({ projectId }),
  });
  return wrapped.session;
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
 * Consume a pre-bound confirmation token and execute the linked apply action
 * directly. Used by the "Apply" button on TemplatePatchPreview so the founder
 * doesn't need the chat agent to re-call the apply tool — clicking the button
 * runs af_apply_template_patch immediately and returns the result.
 *
 * Side effect on success: dispatches an `arm:tool-applied` window event so
 * surfaces that cache server data (TemplatesGrid, audience lists, etc.) can
 * refetch without the founder needing to navigate away and back. Detail
 * payload: `{ toolName, result }`. Listeners filter on `toolName`.
 */
export async function confirmAndExecute(
  sessionId: string,
  token: string,
): Promise<{ ok: true; toolName: string; result: unknown }> {
  const res = await request<{ ok: true; toolName: string; result: unknown }>(
    `/chat/sessions/${encodeURIComponent(sessionId)}/confirm-execute`,
    {
      method: 'POST',
      body: JSON.stringify({ token }),
    },
  );
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('arm:tool-applied', {
        detail: { toolName: res.toolName, result: res.result },
      }),
    );
  }
  return res;
}

/** A single persisted chat message as returned by GET /chat/sessions/:id. */
export interface PersistedChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool_call' | 'tool_result' | 'system';
  /** Anthropic-shaped content — string OR an array of blocks
   *  (text + tool_use). Caller does the shape narrowing. */
  content: unknown;
  createdAt: string;
}

/**
 * Load an existing session's recent messages (last 20, chronological).
 * Used by ChatSlideOver to rehydrate the conversation after a page reload.
 */
export async function getSession(sessionId: string): Promise<{
  id: string;
  projectId: string;
  title: string | null;
  messages: PersistedChatMessage[];
}> {
  const wrapped = await request<{
    session: { id: string; projectId: string; title: string | null };
    messages: PersistedChatMessage[];
  }>(`/chat/sessions/${encodeURIComponent(sessionId)}`);
  return { ...wrapped.session, messages: wrapped.messages };
}

/**
 * Get the most recent active session for the given project.
 * Returns null if none exists.
 *
 * Same wrapping note as createSession — the api shape is
 * `{ data: { session: {...} | null } }` and we have to unwrap the inner
 * `session` field manually.
 */
export async function getActiveSession(
  projectId: string,
): Promise<{ id: string; projectId: string; title: string | null } | null> {
  try {
    const wrapped = await request<{
      session: { id: string; projectId: string; title: string | null } | null;
    }>(`/chat/sessions/active?projectId=${encodeURIComponent(projectId)}`);
    return wrapped.session ?? null;
  } catch {
    return null;
  }
}
