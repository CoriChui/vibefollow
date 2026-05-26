/**
 * onboarding-state-client.ts
 *
 * Server-side onboarding-state surface. Replaces the per-device
 * localStorage scratch (`arm.onboarding.{projectId}`) the wizard used
 * to read/write. Every step now hydrates from `getOnboardingState()`
 * and advances via `advanceOnboarding()`.
 *
 *   GET  /api/projects/:projectId/onboarding-state
 *   POST /api/projects/:projectId/onboarding/advance
 *
 * Pattern mirrors auth-client.ts (shared `request<T>` helper that
 * unwraps the `{ data: T }` envelope and surfaces the `errors[]`
 * message verbatim on failure).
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

function authHeaders(): HeadersInit {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

async function handleResponse<T>(res: Response, path: string): Promise<T> {
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const errors = (body as ApiErrors | null)?.errors;
    const code = errors?.[0]?.code ?? `http_${res.status}`;
    const message = errors?.[0]?.message ?? `${path} → ${res.status}`;
    const err = new Error(message) as Error & { code?: string; status?: number };
    err.code = code;
    err.status = res.status;
    throw err;
  }
  const envelope = (await res.json()) as ApiEnvelope<T>;
  return envelope.data;
}

export interface OnboardingProject {
  id: string;
  name: string;
  timezone: string;
  status: string;
  homepageUrl: string | null;
  onboardingCompletedStep: number;
}

export interface OnboardingProductFacts {
  facts: Record<string, unknown> | null;
}

export interface OnboardingDomain {
  id: string;
  name: string;
  dkimVerified: boolean;
}

export interface OnboardingState {
  project: OnboardingProject;
  onboardingCompletedStep: number;
  productFacts: OnboardingProductFacts | null;
  domain: OnboardingDomain | null;
}

export async function getOnboardingState(projectId: string): Promise<OnboardingState> {
  const path = `/projects/${projectId}/onboarding-state`;
  const res = await fetch(`${API_URL}${path}`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(),
  });
  return handleResponse<OnboardingState>(res, path);
}

export async function advanceOnboarding(
  projectId: string,
  toStep: number,
): Promise<OnboardingProject> {
  const path = `/projects/${projectId}/onboarding/advance`;
  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(),
    body: JSON.stringify({ toStep }),
  });
  return handleResponse<OnboardingProject>(res, path);
}

/**
 * Discriminator returned by the loose `code` field on the error
 * thrown by `getOnboardingState` / `advanceOnboarding`. Callers use
 * this to detect "stale active-project pointer" — i.e. the founder's
 * localStorage `arm.activeProjectId` points at a project that has
 * been deleted server-side — and recover by clearing the pointer +
 * routing back to /projects.
 */
export function isProjectNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; status?: number; message?: string };
  if (e.code === 'project_not_found') return true;
  if (e.status === 404) return true;
  return false;
}
