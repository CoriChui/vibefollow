/**
 * API client for audience endpoints.
 * Follows the same pattern as lib/api/templates.ts.
 */
import { parseWebEnv } from '../env';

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
  const envelope = (await res.json()) as { data: T };
  return envelope.data;
}

// ── Types ─────────────────────────────────────────────────────────────────────

export interface Audience {
  id: string;
  projectId: string;
  name: string;
  predicateJson: Record<string, unknown>;
  cachedCount?: number | null;
  cachedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SaveAudienceBody {
  name: string;
  predicateJson: Record<string, unknown>;
}

// ── API functions ─────────────────────────────────────────────────────────────

export async function listAudiences(projectId: string): Promise<Audience[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/audiences`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<Audience[]>(res);
}

export async function saveAudience(projectId: string, body: SaveAudienceBody): Promise<Audience> {
  const res = await fetch(`${API_URL}/projects/${projectId}/audiences`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(body),
  });
  return handleResponse<Audience>(res);
}

export async function deleteAudience(projectId: string, audienceId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/audiences/${audienceId}`, {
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
