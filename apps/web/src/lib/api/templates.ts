/**
 * API client for template endpoints.
 * Follows the same pattern as brand-profile-client.ts and api.ts.
 * No new dependencies — uses the same fetch / localStorage token convention.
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

async function handleResponse<T>(res: Response): Promise<ApiEnvelope<T>> {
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

  return (await res.json()) as ApiEnvelope<T>;
}

// ── Types ─────────────────────────────────────────────────────────────────────

export interface TemplateVersionPreview {
  html: string;
  text: string;
}

export interface TemplateListItem {
  id: string;
  name: string;
  isDefault: boolean;
  brandSnapshot: Record<string, unknown>;
  slotDefaults: Record<string, unknown>;
  latestVersion: TemplateVersionPreview;
}

export interface TemplatePreview {
  html: string;
  text: string;
}

// ── API functions ─────────────────────────────────────────────────────────────

export async function listTemplates(projectId: string): Promise<{ data: TemplateListItem[] }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/templates`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<TemplateListItem[]>(res);
}

export async function getTemplatePreview(
  projectId: string,
  templateId: string,
): Promise<{ data: TemplatePreview }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/templates/${templateId}/preview`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<TemplatePreview>(res);
}

export async function regenerateTemplates(projectId: string): Promise<{ data: { jobId: string } }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/templates/regenerate`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<{ jobId: string }>(res);
}

export async function setDefaultTemplate(
  projectId: string,
  templateId: string,
): Promise<{ data: TemplateListItem }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/templates/${templateId}/default`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<TemplateListItem>(res);
}
