import { parseWebEnv } from './env';

function getApiUrl(): string {
  try {
    return parseWebEnv(import.meta.env).VITE_API_URL;
  } catch {
    // In test environments import.meta.env may not be fully set; fall back gracefully.
    const raw = (import.meta.env as Record<string, string | undefined>).VITE_API_URL;
    return raw ?? '';
  }
}

const API_URL = getApiUrl();

export interface Founder {
  id: string;
  email: string;
  name: string | null;
  status: 'active' | 'disabled';
  /** Plan governs the per-tier project cap (PLAN_LIMITS.projects). */
  plan: 'trial' | 'startup' | 'growing' | 'scale' | 'enterprise';
  /**
   * `true` renders the chat-first dashboard (inline chat surface +
   * icon-only left rail + hero voice card). `false` renders the
   * original labeled-sidebar layout. Toggleable from the rail bottom
   * and Settings → Preferences. Defaults to `true` for new founders.
   */
  chatFirstUiMode: boolean;
}

interface ApiEnvelope<T> {
  data: T;
}

interface ApiErrors {
  errors: Array<{ code: string; message: string; field?: string }>;
}

/** Sentinel so me() can detect a clean 401 without an error body. */
export class UnauthorizedError extends Error {
  constructor() {
    super('Unauthorized');
    this.name = 'UnauthorizedError';
  }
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
    // Try to parse error envelope
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      if (res.status === 401) throw new UnauthorizedError();
      throw new Error(`HTTP ${res.status}`);
    }
    const errBody = body as ApiErrors;
    if (errBody?.errors?.length) {
      throw new Error(errBody.errors[0].message);
    }
    if (res.status === 401) throw new UnauthorizedError();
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

interface AuthResult {
  accessToken: string;
  founder: Founder;
}

export async function register(params: {
  email: string;
  password: string;
  name?: string;
}): Promise<AuthResult> {
  return request<AuthResult>('/auth/register', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function login(params: { email: string; password: string }): Promise<AuthResult> {
  return request<AuthResult>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function loginWithGoogle(): void {
  window.location.assign(`${API_URL}/auth/google`);
}

/**
 * Per-project concierge state returned by /api/auth/me. Drives the
 * chat-first onboarding banner + celebration UX (M2). Empty array for
 * founders with no projects. Dismissal flags live in localStorage —
 * the server only reports the truth about `firstEventReceivedAt`.
 */
export interface ConciergeProjectState {
  projectId: string;
  state: 'pre_event' | 'first_event_seen' | 'active';
  firstEventReceivedAt: string | null;
}

export interface MeResponse {
  founder: Founder;
  isAdmin: boolean;
  concierge: ConciergeProjectState[];
}

export async function me(): Promise<MeResponse | null> {
  try {
    return await request<MeResponse>('/auth/me');
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return null;
    }
    throw err;
  }
}

/**
 * Logout: the API does not yet expose a DELETE /auth/me endpoint.
 * We clear the arm_session cookie client-side and invalidate local state.
 * When the backend adds a logout endpoint this function should call it instead.
 *
 * @notes No server-side session invalidation occurs — the cookie is cleared client-side only.
 */
export function logout(): void {
  document.cookie = 'arm_session=; Max-Age=0; Path=/; SameSite=Lax';
}

/**
 * Flip the founder's chat-first UI mode. Returns the updated founder
 * row so callers can rehydrate context atomically. Persists across
 * sessions because the boolean lives on the Founder row.
 */
export async function setChatFirstUiMode(chatFirstUiMode: boolean): Promise<Founder> {
  return request<Founder>('/auth/me/ui-mode', {
    method: 'PATCH',
    body: JSON.stringify({ chatFirstUiMode }),
  });
}

export interface Project {
  id: string;
  name: string;
  timezone: string;
  status: string;
  founderId: string;
  createdAt: string;
  updatedAt: string;
  /**
   * Billing tier of the project. `trial` is the free tier; `startup` /
   * `growing` / `scale` / `enterprise` are paid. Already serialised by
   * `GET /api/projects` (the controller returns the full Project row).
   * Gates paid-only surfaces such as multi-step sequences — trial
   * projects send via cohort instead and cannot build sequences.
   */
  plan?: 'trial' | 'startup' | 'growing' | 'scale' | 'enterprise';
  /** Server-side onboarding progress. 0 = step 1 not done, 5 = wizard complete.
   *  Replaces the per-device localStorage scratch the SPA used to keep. */
  onboardingCompletedStep?: number;
  /** Founder-entered homepage URL captured during step 1. */
  homepageUrl?: string | null;
  /**
   * Display name of the project's AI revenue manager. Surfaces in the
   * chat-dock placeholder, email signature, and LLM system prompt. NOT
   * NULL on the server (DB default 'Reese'), so always set on responses
   * — typed optional only because legacy serialised cache entries from
   * before 2026-05-28 don't carry the field.
   */
  assistantName?: string;
}

interface ProjectsEnvelope {
  data: Project[];
  meta: { pagination: { total: number; offset: number; limit: number } };
}

export async function getProjects(): Promise<Project[]> {
  const res = await fetch(`${API_URL}/projects?offset=0&limit=20`, {
    credentials: 'include',
  });
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      /* ignore parse errors */
    }
    const errBody = body as ApiErrors | undefined;
    if (errBody?.errors?.length) throw new Error(errBody.errors[0].message);
    throw new Error(`HTTP ${res.status}`);
  }
  const envelope = (await res.json()) as ProjectsEnvelope;
  return envelope.data;
}

export async function createProject(params: { name: string; timezone: string }): Promise<Project> {
  return request<Project>('/projects', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

/**
 * DELETE /api/projects/:id — permanently delete a project and (server-side
 * cascade) all of its data. Irreversible.
 */
export async function deleteProject(projectId: string): Promise<{ id: string }> {
  return request<{ id: string }>(`/projects/${projectId}`, { method: 'DELETE' });
}

/**
 * PATCH /api/projects/:id/details — update name and/or timezone on an
 * existing project. Added 2026-05-26 to unblock the onboarding step-1
 * "I want to rename this project" flow.
 */
export async function updateProjectDetails(
  projectId: string,
  params: {
    name?: string;
    timezone?: string;
    homepageUrl?: string;
    assistantName?: string;
  },
): Promise<Project> {
  return request<Project>(`/projects/${projectId}/details`, {
    method: 'PATCH',
    body: JSON.stringify(params),
  });
}
