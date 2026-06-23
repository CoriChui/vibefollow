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

export type AuthMethod = 'google' | 'password';
export type AdminUserPlan = 'trial' | 'startup' | 'growing' | 'scale' | 'enterprise';

/** A single founder row in the admin users table. Date fields arrive as ISO strings. */
export interface AdminUserRow {
  id: string;
  email: string;
  name: string | null;
  plan: AdminUserPlan;
  createdAt: string;
  lastLoginAt: string | null;
  authMethod: AuthMethod;
  status: 'active' | 'disabled';
  projectCount: number;
  totalEvents: number;
  totalDrafts: number;
  totalSent: number;
  viaDemo: boolean;
}

/** Full per-project breakdown surfaced on the founder detail view. */
export interface AdminUserProjectDetail {
  id: string;
  name: string;
  homepageUrl: string | null;
  status: string;
  onboardingCompletedStep: number;
  draftGenerationStrategy: string | null;
  language: string | null;
  createdAt: string;
  vibe: string | null;
  brandScrapedAt: string | null;
  kbSources: number;
  kbChunks: number;
  trackedUsers: number;
  events: number;
  drafts: { total: number; byStatus: Record<string, number> };
  emailsSent: number;
  domain: { name: string; dkimVerified: boolean } | null;
  activeEnrollments: number;
  mailingAddressSet: boolean;
}

/** Full founder profile returned by GET /admin/users/:id. */
export interface AdminUserDetail {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  plan: AdminUserPlan;
  planExpiresAt: string | null;
  status: 'active' | 'disabled';
  authMethod: AuthMethod;
  viaDemo: boolean;
  demoDomain: string | null;
  projects: AdminUserProjectDetail[];
}

export interface PaginationMeta {
  total: number;
  offset: number;
  limit: number;
}

export interface AdminUsersListResponse {
  data: AdminUserRow[];
  meta: { pagination: PaginationMeta };
}

export interface AdminUserDetailResponse {
  data: AdminUserDetail;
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

async function throwFromError(res: Response): Promise<never> {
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

export async function listAdminUsers(
  opts: { offset?: number; limit?: number; search?: string } = {},
): Promise<AdminUsersListResponse> {
  const params = new URLSearchParams();
  if (opts.offset !== undefined) params.set('offset', String(opts.offset));
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));
  if (opts.search !== undefined && opts.search !== '') params.set('search', opts.search);

  const qs = params.toString();
  const url = `${API_URL}/admin/users${qs ? `?${qs}` : ''}`;

  const res = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });

  if (!res.ok) {
    await throwFromError(res);
  }

  return res.json() as Promise<AdminUsersListResponse>;
}

export async function getAdminUser(id: string): Promise<AdminUserDetailResponse> {
  const res = await fetch(`${API_URL}/admin/users/${id}`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });

  if (!res.ok) {
    await throwFromError(res);
  }

  return res.json() as Promise<AdminUserDetailResponse>;
}
