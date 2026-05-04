/**
 * trigger-rules-client.ts
 *
 * REST client for the trigger-rules API surface.
 *   GET    /api/projects/:projectId/trigger-rules
 *   PATCH  /api/projects/:projectId/trigger-rules/:ruleId
 *   DELETE /api/projects/:projectId/trigger-rules/:ruleId
 *   POST   /api/projects/:projectId/trigger-rules/:ruleId/dry-run
 *
 * Follows the same pattern as settings-client.ts and onboarding-client.ts.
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

// ── Types ─────────────────────────────────────────────────────────────────────

export interface CloneHistoryItem {
  id: string;
  name: string;
  kind: string;
  enabled: boolean;
  priority: number;
  createdAt: string;
}

export interface TriggerRule {
  id: string;
  kind: string;
  name: string;
  enabled: boolean;
  priority: number;
  predicateJson: Record<string, unknown>;
  audienceSize: number | null;
  lastDryRunAt: string | null;
  lastDryRunCount: number | null;
  templateId: string | null;
  cloneOfRuleId: string | null;
  createdAt: string;
  updatedAt: string;
  cloneHistory: CloneHistoryItem[];
}

export interface PatchTriggerRulePayload {
  enabled?: boolean;
  priority?: number;
  name?: string;
  predicateJson?: Record<string, unknown>;
  templateId?: string | null;
}

export interface DryRunResult {
  audienceSize: number;
  more: boolean;
  took_ms: number;
}

// ── API functions ─────────────────────────────────────────────────────────────

export async function listTriggerRules(projectId: string): Promise<TriggerRule[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/trigger-rules`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<TriggerRule[]>(res);
}

export async function patchTriggerRule(
  projectId: string,
  ruleId: string,
  patch: PatchTriggerRulePayload,
): Promise<TriggerRule> {
  const res = await fetch(`${API_URL}/projects/${projectId}/trigger-rules/${ruleId}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(patch),
  });
  return handleResponse<TriggerRule>(res);
}

export async function deleteTriggerRule(projectId: string, ruleId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/trigger-rules/${ruleId}`, {
    method: 'DELETE',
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
}

export async function dryRunTriggerRule(projectId: string, ruleId: string): Promise<DryRunResult> {
  const res = await fetch(`${API_URL}/projects/${projectId}/trigger-rules/${ruleId}/dry-run`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<DryRunResult>(res);
}
