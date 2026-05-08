/**
 * API client for sequence endpoints.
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

async function handleVoidResponse(res: Response): Promise<void> {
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

// ── Types ─────────────────────────────────────────────────────────────────────

export type SequenceStatus = 'draft' | 'active' | 'paused';

export interface SequenceStep {
  id: string;
  sequenceId: string;
  stepIndex: number;
  // Nullable: the backend DTO marks templateId optional (a step can be drafted
  // without a chosen template), and seed data leaves it empty. Renderers must
  // guard before calling string ops on this field.
  templateId: string | null;
  templateName?: string | null;
  delayHours: number;
  variantKey?: string | null;
}

export interface Sequence {
  id: string;
  projectId: string;
  name: string;
  status: SequenceStatus;
  audienceId?: string | null;
  steps: SequenceStep[];
  enrollmentCount?: number | null;
  lastActivityAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSequenceStepBody {
  templateId: string;
  delayHours: number;
  variantKey?: string;
}

export interface CreateSequenceBody {
  name: string;
  audienceId?: string;
  steps: CreateSequenceStepBody[];
}

// ── API functions ─────────────────────────────────────────────────────────────

export async function listSequences(projectId: string): Promise<Sequence[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/sequences`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<Sequence[]>(res);
}

export async function getSequence(projectId: string, sequenceId: string): Promise<Sequence> {
  const res = await fetch(`${API_URL}/projects/${projectId}/sequences/${sequenceId}`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<Sequence>(res);
}

export async function createSequence(
  projectId: string,
  body: CreateSequenceBody,
): Promise<Sequence> {
  const res = await fetch(`${API_URL}/projects/${projectId}/sequences`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(body),
  });
  return handleResponse<Sequence>(res);
}

export async function activateSequence(projectId: string, sequenceId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/sequences/${sequenceId}/activate`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleVoidResponse(res);
}

export async function pauseSequence(projectId: string, sequenceId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/sequences/${sequenceId}/pause`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleVoidResponse(res);
}

export async function resumeSequence(projectId: string, sequenceId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/sequences/${sequenceId}/resume`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleVoidResponse(res);
}
