/**
 * Frontend client for /api/projects/:projectId/sequences.
 *
 * Mirrors the request shape used elsewhere in this app:
 * `Authorization: Bearer <jwt>` from `localStorage.arm.token`,
 * `{ data: ... }` envelope on responses.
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

function makeHeaders(): HeadersInit {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers['Authorization'] = `Bearer ${token}`;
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
      throw new Error(errBody.errors.map((e) => e.message).join('; '));
    }
    throw new Error(`HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  const body = (await res.json()) as ApiEnvelope<T>;
  return body.data;
}

// ── Types ────────────────────────────────────────────────────────────────────

export type SequenceStatus = 'draft' | 'active' | 'paused';

export interface SequenceStep {
  id: string;
  position: number;
  templateId: string | null;
  delayHours: number;
  variantKey: string;
}

export interface Sequence {
  id: string;
  projectId: string;
  name: string;
  status: SequenceStatus;
  audienceId: string | null;
  triggerRuleConfigId: string | null;
  exitOnReply: boolean;
  goalKeyActionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SequenceWithSteps extends Sequence {
  steps: SequenceStep[];
}

export interface SequenceEnrolmentCounts {
  active: number;
  byStep: Array<{ stepIndex: number; count: number }>;
  completed: number;
  exitedEarly: number;
}

export interface SequenceDetail extends SequenceWithSteps {
  enrollmentCount: number;
  enrolmentCounts: SequenceEnrolmentCounts;
}

export interface CreateSequenceStepInput {
  templateId?: string;
  delayHours: number;
  variantKey?: string;
}

export interface CreateSequenceInput {
  name: string;
  triggerRuleConfigId?: string;
  audienceId?: string;
  steps: CreateSequenceStepInput[];
}

// ── API ──────────────────────────────────────────────────────────────────────

export async function listSequences(projectId: string): Promise<Sequence[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/sequences`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<Sequence[]>(res);
}

export async function getSequence(projectId: string, sequenceId: string): Promise<SequenceDetail> {
  const res = await fetch(`${API_URL}/projects/${projectId}/sequences/${sequenceId}`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<SequenceDetail>(res);
}

export async function createSequence(
  projectId: string,
  input: CreateSequenceInput,
): Promise<SequenceWithSteps> {
  const res = await fetch(`${API_URL}/projects/${projectId}/sequences`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(input),
  });
  return handleResponse<SequenceWithSteps>(res);
}

export async function deleteSequence(projectId: string, sequenceId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/sequences/${sequenceId}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: makeHeaders(),
  });
  await handleResponse<void>(res);
}

export async function activateSequence(projectId: string, sequenceId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/sequences/${sequenceId}/activate`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  await handleResponse<void>(res);
}

export async function pauseSequence(projectId: string, sequenceId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/sequences/${sequenceId}/pause`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  await handleResponse<void>(res);
}
