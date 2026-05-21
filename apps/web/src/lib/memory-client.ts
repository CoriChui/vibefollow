/**
 * Client for the founder-editable company memory surface (Settings → Content).
 *
 * Hits the existing /api/projects/:id/knowledge endpoints — memory notes
 * are stored as `text`-type KnowledgeSources so they flow through the
 * same chunking + embedding + RAG retrieval pipeline as PDFs / URLs.
 * No new backend surface required.
 *
 * Filtering: the list endpoint returns every source regardless of type;
 * `listMemoryNotes` filters down to `type === 'text'` so the memory UI
 * doesn't show uploaded PDFs.
 */

import { parseWebEnv } from './env';

// Lazy + try/catch so importing this module doesn't throw a ZodError
// in test environments without VITE_API_URL. Matches every other
// client in this directory (users-client, settings-client, etc.).
function getApiUrl(): string {
  try {
    return parseWebEnv(import.meta.env).VITE_API_URL;
  } catch {
    const raw = (import.meta.env as Record<string, string | undefined>).VITE_API_URL;
    return raw ?? '';
  }
}

const API_URL = getApiUrl();

export interface KnowledgeSource {
  id: string;
  type: 'url' | 'file' | 'text';
  status: 'auto_imported' | 'client_added' | 'stale';
  title: string | null;
  url: string | null;
  filename: string | null;
  mimeType: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ApiErrors {
  errors: Array<{ code: string; message: string }>;
}

function makeHeaders(): HeadersInit {
  return { 'Content-Type': 'application/json' };
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new Error(`HTTP ${res.status}`);
    }
    const e = body as ApiErrors;
    if (e?.errors?.length) throw new Error(e.errors[0].message);
    throw new Error(`HTTP ${res.status}`);
  }
  // 204 no-content
  if (res.status === 204) return undefined as unknown as T;
  const wrapped = (await res.json()) as { data: T };
  return wrapped.data;
}

export async function addMemoryNote(
  projectId: string,
  title: string,
  content: string,
): Promise<{ id: string }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/knowledge/sources/text`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify({ title, content }),
  });
  return handle<{ id: string }>(res);
}

export async function listMemoryNotes(projectId: string): Promise<KnowledgeSource[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/knowledge/sources`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  const all = await handle<KnowledgeSource[]>(res);
  return all.filter((s) => s.type === 'text');
}

export async function deleteMemoryNote(projectId: string, sourceId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/knowledge/sources/${sourceId}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: makeHeaders(),
  });
  if (!res.ok && res.status !== 204) {
    throw new Error(`HTTP ${res.status}`);
  }
}
