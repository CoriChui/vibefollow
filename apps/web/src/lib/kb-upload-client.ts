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

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ExtractionSection {
  id: string;
  heading: string | null;
  preview: string;
  fullText: string;
  tokenCount: number;
}

export interface ExtractionResult {
  extractionId: string;
  filename: string;
  sections: ExtractionSection[];
  totalTokens: number;
}

export interface CommitResult {
  sourcesCreated: number;
  chunksCreated: number;
  filename: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

interface ApiErrors {
  errors: Array<{ code: string; message: string; field?: string }>;
}

interface ApiEnvelope<T> {
  data: T;
}

function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

function makeBearerHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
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
      const message = errBody.errors
        .map((e) => (e.field ? `${e.field}: ${e.message}` : e.message))
        .join('; ');
      throw new Error(message);
    }
    throw new Error(`HTTP ${res.status}`);
  }

  const body = (await res.json()) as ApiEnvelope<T>;
  return body.data;
}

// ── API functions ─────────────────────────────────────────────────────────────

/**
 * Upload a document file and extract its sections for review.
 * Endpoint: POST /api/projects/:projectId/knowledge/sources/file/extract
 */
export async function uploadAndExtract(projectId: string, file: File): Promise<ExtractionResult> {
  const formData = new FormData();
  formData.append('file', file);

  const res = await fetch(`${API_URL}/projects/${projectId}/knowledge/sources/file/extract`, {
    method: 'POST',
    credentials: 'include',
    headers: makeBearerHeaders(),
    body: formData,
  });

  return handleResponse<ExtractionResult>(res);
}

/**
 * Commit selected sections from a pending extraction to the knowledge base.
 * Endpoint: POST /api/projects/:projectId/knowledge/sources/file/commit
 */
export async function commitExtraction(
  projectId: string,
  extractionId: string,
  selectedSectionIds: string[],
): Promise<CommitResult> {
  const res = await fetch(`${API_URL}/projects/${projectId}/knowledge/sources/file/commit`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      ...makeBearerHeaders(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ extractionId, selectedSectionIds }),
  });

  return handleResponse<CommitResult>(res);
}
