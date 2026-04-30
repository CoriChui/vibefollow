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

export type FrequencyPreset = 'conservative' | 'balanced' | 'aggressive';

/** Read-only settings shape returned by GET /api/projects/:id/settings */
export interface ProjectSettings {
  frequencyPreset: FrequencyPreset;
  deadlineHours: number;
  quietHoursStart: number;
  quietHoursEnd: number;
  autoSendEnabled: boolean;
  fromAddress: string | null;
  replyTo: string | null;
  smtpConfigured: boolean;
  smtpHostMasked?: string;
  smtpUserMasked?: string;
}

/** SMTP sub-object for update requests */
export interface SmtpUpdateDto {
  host: string;
  port: number;
  user: string;
  pass: string;
  secure: boolean;
}

/** Partial update DTO — all fields optional */
export interface UpdateSettingsDto {
  frequencyPreset?: FrequencyPreset;
  deadlineHours?: number;
  quietHoursStart?: number;
  quietHoursEnd?: number;
  autoSendEnabled?: boolean;
  fromAddress?: string;
  replyTo?: string;
  smtp?: SmtpUpdateDto;
}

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

export async function getSettings(projectId: string): Promise<ProjectSettings> {
  const res = await fetch(`${API_URL}/projects/${projectId}/settings`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<ProjectSettings>(res);
}

export async function updateSettings(
  projectId: string,
  dto: UpdateSettingsDto,
): Promise<ProjectSettings> {
  const res = await fetch(`${API_URL}/projects/${projectId}/settings`, {
    method: 'PATCH',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(dto),
  });
  return handleResponse<ProjectSettings>(res);
}

export async function sendTestEmail(projectId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/settings/test-email`, {
    method: 'POST',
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
  // The test-email controller returns 200 with { data: { ok: false, error } } when
  // Postmark rejects the send (e.g. pending-approval guard, suppressed recipient).
  // Surface the error to the UI rather than silently rendering "Sent — check your inbox."
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return; // tolerate empty body
  }
  const okBody = body as { data?: { ok?: boolean; error?: string } };
  if (okBody?.data && okBody.data.ok === false) {
    throw new Error(okBody.data.error ?? 'Test email send failed');
  }
}
