// Client for cohort-wide bulk actions on an implicit queue cluster — wraps
// ClusterActionsController. Selector-based: acts on EVERY draft matching
// (triggerRule, status), not just the loaded page. Mirrors
// cohort-actions-client.ts for grep-discoverability.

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

function makeHeaders(): HeadersInit {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new Error(`HTTP ${res.status}`);
    }
    const errBody = body as { errors?: Array<{ code: string; message: string }> };
    if (errBody?.errors?.length) {
      throw new Error(errBody.errors[0].message);
    }
    throw new Error(`HTTP ${res.status}`);
  }
  const envelope = (await res.json()) as { data: T };
  return envelope.data;
}

export interface ClusterSelector {
  triggerRule: string;
  status: string;
}

export interface ClusterActionResult {
  triggerRule: string;
  status: string;
  /** Number of drafts transitioned by this call. */
  affected: number;
}

export async function approveDraftCluster(
  projectId: string,
  selector: ClusterSelector,
): Promise<ClusterActionResult> {
  const res = await fetch(`${API_URL}/projects/${projectId}/drafts/bulk/approve`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(selector),
  });
  return handle<ClusterActionResult>(res);
}

export async function skipDraftCluster(
  projectId: string,
  selector: ClusterSelector,
): Promise<ClusterActionResult> {
  const res = await fetch(`${API_URL}/projects/${projectId}/drafts/bulk/skip`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(selector),
  });
  return handle<ClusterActionResult>(res);
}

export async function postponeDraftCluster(
  projectId: string,
  selector: ClusterSelector,
  hours: 1 | 2 | 3 | 4 | 8 | 24,
): Promise<ClusterActionResult> {
  const res = await fetch(`${API_URL}/projects/${projectId}/drafts/bulk/postpone`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify({ ...selector, hours }),
  });
  return handle<ClusterActionResult>(res);
}

export async function sendNowDraftCluster(
  projectId: string,
  selector: ClusterSelector,
): Promise<ClusterActionResult> {
  const res = await fetch(`${API_URL}/projects/${projectId}/drafts/bulk/send-now`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(selector),
  });
  return handle<ClusterActionResult>(res);
}
