import { parseWebEnv } from './env';
import type { LifecycleStage } from '@ai-revenue-manager/shared';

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

/** Local TrackedUser type — mirrors the API shape without importing Prisma types. */
export interface TrackedUser {
  id: string;
  projectId: string;
  externalId: string;
  email: string | null;
  name: string | null;
  lifecycleStage: LifecycleStage;
  metadata: Record<string, unknown>;
  unsubscribedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaginationMeta {
  total: number;
  offset: number;
  limit: number;
}

export interface TrackedUsersListResponse {
  data: TrackedUser[];
  meta: { pagination: PaginationMeta };
}

interface ApiErrors {
  errors: Array<{ code: string; message: string; field?: string }>;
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

/**
 * Profile shape from `GET /api/projects/:projectId/tracked-users/:id/profile`.
 * Mirrors `TrackedUserProfile` in services/api/src/modules/lifecycle/lifecycle.types.ts.
 */
export interface KeyActionProgress {
  name: string;
  count: number;
  requiredCount: number;
  satisfied: boolean;
}

export interface TrackedUserProfile {
  id: string;
  externalUserId: string;
  email: string | null;
  timezone: string | null;
  lifecycleStage: LifecycleStage;
  engagementScore: number;
  lastEventAt: string | null;
  daysSinceLastEvent: number | null;
  keyActionsDone: KeyActionProgress[];
  keyActionsMissing: KeyActionProgress[];
  createdAt: string;
  updatedAt: string;
}

export async function getTrackedUserProfile(
  projectId: string,
  trackedUserId: string,
): Promise<TrackedUserProfile> {
  const url = `${API_URL}/projects/${projectId}/tracked-users/${trackedUserId}/profile`;
  const res = await fetch(url, {
    method: 'GET',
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
  const wrapped = (await res.json()) as { data: TrackedUserProfile };
  return wrapped.data;
}

export async function listTrackedUsers(
  projectId: string,
  opts: {
    lifecycleStage?: LifecycleStage;
    audienceId?: string;
    offset?: number;
    limit?: number;
    search?: string;
  } = {},
): Promise<TrackedUsersListResponse> {
  const params = new URLSearchParams();
  if (opts.lifecycleStage !== undefined) params.set('lifecycleStage', opts.lifecycleStage);
  if (opts.audienceId !== undefined) params.set('audienceId', opts.audienceId);
  if (opts.offset !== undefined) params.set('offset', String(opts.offset));
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));
  if (opts.search !== undefined) params.set('search', opts.search);

  const qs = params.toString();
  const url = `${API_URL}/projects/${projectId}/tracked-users${qs ? `?${qs}` : ''}`;

  const res = await fetch(url, {
    method: 'GET',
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

  return res.json() as Promise<TrackedUsersListResponse>;
}
