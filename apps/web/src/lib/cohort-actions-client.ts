// Client for the cohort review surface — wraps the five endpoints exposed
// by CohortActionsController on the backend. Naming mirrors the per-draft
// action client in `drafts-client.ts` for grep-discoverability.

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

export interface CohortActionResult {
  cohortDraftId: string;
  /** Drafts mutated by this call. */
  affected: number;
  /** Drafts that matched the cohort but were already terminal (sent/skipped/expired). */
  skipped: number;
}

export interface CohortStats {
  cohortDraftId: string;
  recipients: number;
  pending: number;
  sent: number;
  skipped: number;
  replies: number;
}

export async function approveCohort(
  projectId: string,
  cohortDraftId: string,
): Promise<CohortActionResult> {
  const res = await fetch(
    `${API_URL}/projects/${projectId}/cohort-drafts/${cohortDraftId}/approve`,
    { method: 'POST', credentials: 'include', headers: makeHeaders() },
  );
  return handle<CohortActionResult>(res);
}

export async function skipCohort(
  projectId: string,
  cohortDraftId: string,
): Promise<CohortActionResult> {
  const res = await fetch(`${API_URL}/projects/${projectId}/cohort-drafts/${cohortDraftId}/skip`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handle<CohortActionResult>(res);
}

/**
 * Send a cluster's still-mutable children immediately — bypasses the autopilot
 * deadline window. Backend: flips status → approved and deadline_at → now() for
 * every non-terminal child, then enqueues an off-schedule deadline-cron tick
 * so the flip to auto_sent happens within seconds. Quiet-hours + throttle
 * gates still apply (a draft inside the founder's quiet window will be re-
 * deferred by the cron, which is the intended "send now, respect compliance"
 * semantics).
 */
export async function sendCohortNow(
  projectId: string,
  cohortDraftId: string,
): Promise<CohortActionResult> {
  const res = await fetch(
    `${API_URL}/projects/${projectId}/cohort-drafts/${cohortDraftId}/send-now`,
    { method: 'POST', credentials: 'include', headers: makeHeaders() },
  );
  return handle<CohortActionResult>(res);
}

export async function postponeCohort(
  projectId: string,
  cohortDraftId: string,
  hours: 1 | 2 | 3 | 4 | 8 | 24,
): Promise<CohortActionResult> {
  const res = await fetch(
    `${API_URL}/projects/${projectId}/cohort-drafts/${cohortDraftId}/postpone`,
    {
      method: 'POST',
      credentials: 'include',
      headers: makeHeaders(),
      body: JSON.stringify({ hours }),
    },
  );
  return handle<CohortActionResult>(res);
}

export async function editCohort(
  projectId: string,
  cohortDraftId: string,
  patch: { subjectTemplate?: string; bodyTextTemplate?: string; bodyHtmlTemplate?: string },
): Promise<CohortActionResult> {
  const res = await fetch(`${API_URL}/projects/${projectId}/cohort-drafts/${cohortDraftId}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(patch),
  });
  return handle<CohortActionResult>(res);
}

export async function getCohortStats(
  projectId: string,
  cohortDraftId: string,
): Promise<CohortStats> {
  const res = await fetch(`${API_URL}/projects/${projectId}/cohort-drafts/${cohortDraftId}/stats`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handle<CohortStats>(res);
}
