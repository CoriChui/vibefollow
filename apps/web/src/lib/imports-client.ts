/**
 * imports-client — REST client for the CSV import endpoints.
 *
 * Mirrors the canonical shapes from `@ai-revenue-manager/shared`. We
 * re-declare the wire types here (rather than importing from the
 * shared package) for two reasons:
 *
 *   1. The frontend bundle stays narrow — shared's Zod runtime is
 *      already present elsewhere; not pulling it in for static types
 *      keeps the surface honest.
 *   2. The wizard's local UI types diverge slightly from the wire
 *      types (e.g. "uploadProgress" lives only client-side).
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

export type CsvImportJobStatus =
  | 'queued'
  | 'parsing'
  | 'mapping_pending'
  | 'importing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface CsvColumnMapping {
  email: string | null;
  external_user_id: string | null;
  signup_at: string | null;
  timezone: string | null;
  first_name: string | null;
  last_name: string | null;
  traits: string[];
}

export interface CsvImportJob {
  id: string;
  projectId: string;
  status: CsvImportJobStatus;
  filename: string;
  sizeBytes: number;
  detectedHeaders: string[];
  aiMapping: CsvColumnMapping | null;
  columnMapping: CsvColumnMapping | null;
  fireWelcomeEmails: boolean;
  rowsTotal: number;
  rowsCreated: number;
  rowsUpdated: number;
  rowsSkipped: number;
  rowsErrored: number;
  startedAt: string | null;
  finishedAt: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CsvImportPreview {
  headers: string[];
  rows: Record<string, string>[];
}

interface Envelope<T> {
  data: T;
}

function authHeaders(): HeadersInit {
  const headers: Record<string, string> = {};
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

function jsonHeaders(): HeadersInit {
  return { ...authHeaders(), 'Content-Type': 'application/json' };
}

async function readErrorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { errors?: Array<{ code: string; message: string }> };
    if (body.errors && body.errors.length > 0) return body.errors[0].message;
  } catch {
    // fall through
  }
  return `HTTP ${res.status}`;
}

export async function uploadCsv(projectId: string, file: File): Promise<CsvImportJob> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API_URL}/projects/${projectId}/imports/csv`, {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(),
    body: form,
  });
  if (!res.ok) throw new Error(await readErrorMessage(res));
  const body = (await res.json()) as Envelope<CsvImportJob>;
  return body.data;
}

export async function getImport(projectId: string, jobId: string): Promise<CsvImportJob> {
  const res = await fetch(`${API_URL}/projects/${projectId}/imports/${jobId}`, {
    credentials: 'include',
    headers: jsonHeaders(),
  });
  if (!res.ok) throw new Error(await readErrorMessage(res));
  const body = (await res.json()) as Envelope<CsvImportJob>;
  return body.data;
}

export async function getImportPreview(
  projectId: string,
  jobId: string,
): Promise<CsvImportPreview> {
  const res = await fetch(`${API_URL}/projects/${projectId}/imports/${jobId}/preview`, {
    credentials: 'include',
    headers: jsonHeaders(),
  });
  if (!res.ok) throw new Error(await readErrorMessage(res));
  const body = (await res.json()) as Envelope<CsvImportPreview>;
  return body.data;
}

export async function confirmImport(
  projectId: string,
  jobId: string,
  payload: { columnMapping: CsvColumnMapping; fireWelcomeEmails: boolean },
): Promise<CsvImportJob> {
  const res = await fetch(`${API_URL}/projects/${projectId}/imports/${jobId}/confirm`, {
    method: 'POST',
    credentials: 'include',
    headers: jsonHeaders(),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await readErrorMessage(res));
  const body = (await res.json()) as Envelope<CsvImportJob>;
  return body.data;
}

export async function cancelImport(projectId: string, jobId: string): Promise<CsvImportJob> {
  const res = await fetch(`${API_URL}/projects/${projectId}/imports/${jobId}/cancel`, {
    method: 'POST',
    credentials: 'include',
    headers: jsonHeaders(),
  });
  if (!res.ok) throw new Error(await readErrorMessage(res));
  const body = (await res.json()) as Envelope<CsvImportJob>;
  return body.data;
}

export function errorCsvUrl(projectId: string, jobId: string): string {
  return `${API_URL}/projects/${projectId}/imports/${jobId}/errors.csv`;
}
