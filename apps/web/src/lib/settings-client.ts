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

/**
 * Per-platform social URLs rendered in the email footer. Mirrors the
 * backend BrandSocialsDto / render-brand-footer's BrandSocials. Each
 * field is optional; absent / empty values omit that platform.
 */
export interface BrandSocials {
  facebook?: string;
  instagram?: string;
  x?: string;
  linkedin?: string;
  youtube?: string;
  tiktok?: string;
}

/** Read-only settings shape returned by GET /api/projects/:id/settings */
export interface ProjectSettings {
  frequencyPreset: FrequencyPreset;
  deadlineHours: number;
  quietHoursStart: number;
  quietHoursEnd: number;
  autoSendEnabled: boolean;
  replyTo: string | null;
  voiceInstructions: string | null;
  fromLocalPart: string;
  /**
   * Phase-4c: draft-generation engine choice. Default (cohort_with_opener)
   * comes from the server's column default; legacy projects may have
   * `per_user_sonnet`. UI exposes a radio group on Settings → Sending.
   */
  draftGenerationStrategy:
    | 'per_user_sonnet'
    | 'per_user_haiku'
    | 'cohort_only'
    | 'cohort_with_opener';
  hasAvatar: boolean;
  avatarUpdatedAt: string | null;
  // Email footer (see docs/email-footer-2026-05-27.md)
  brandLogoUrl: string | null;
  brandTagline: string | null;
  brandSocials: BrandSocials | null;
  mailingAddress: string | null;
  /**
   * Per-project email language (BCP-47, lowercase, e.g. `en`/`ru`/`es`).
   * `null` falls back to `en` server-side. Auto-detected from the brand
   * content at onboarding; founder-overridable in Settings → Content.
   */
  language: string | null;
}

/** Partial update DTO — all fields optional. Backend rejects any smtp_* / fromAddress keys
 *  with 400 ValidationError; sending is now provider-managed via the email-domain wizard. */
export interface UpdateSettingsDto {
  frequencyPreset?: FrequencyPreset;
  deadlineHours?: number;
  quietHoursStart?: number;
  quietHoursEnd?: number;
  autoSendEnabled?: boolean;
  replyTo?: string;
  voiceInstructions?: string;
  fromLocalPart?: string;
  draftGenerationStrategy?:
    | 'per_user_sonnet'
    | 'per_user_haiku'
    | 'cohort_only'
    | 'cohort_with_opener';
  brandLogoUrl?: string | null;
  brandTagline?: string | null;
  brandSocials?: BrandSocials | null;
  mailingAddress?: string | null;
  /** BCP-47 lowercase code; empty string clears it (server falls back to `en`). */
  language?: string;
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

/** Upload an avatar PNG/JPEG/WebP/GIF (≤ 5 MB). Server resizes to 200×200 PNG. */
export async function uploadAvatar(projectId: string, file: File): Promise<{ updatedAt: string }> {
  const formData = new FormData();
  formData.append('file', file);
  const token = getToken();
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${API_URL}/projects/${projectId}/settings/avatar`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: formData,
  });
  return handleResponse<{ updatedAt: string }>(res);
}

/** Remove the current avatar. Server clears the bytes; future emails omit the avatar block. */
export async function removeAvatar(projectId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/settings/avatar`, {
    method: 'DELETE',
    credentials: 'include',
    headers: makeHeaders(),
  });
  if (!res.ok && res.status !== 204) {
    throw new Error(`HTTP ${res.status}`);
  }
}

/** Public avatar URL (no auth). Cache-busted via ?v=<timestamp>. */
export function getAvatarUrl(projectId: string, avatarUpdatedAt: string | null): string {
  const v = avatarUpdatedAt ? new Date(avatarUpdatedAt).getTime() : '';
  return `${API_URL}/projects/${projectId}/avatar?v=${v}`;
}

/** Footer-scrape candidates returned by GET /brand-profile/footer-suggestions. */
export interface FooterScrapeCandidates {
  brandLogoUrl: string | null;
  brandTagline: string | null;
  brandSocials: BrandSocials;
  mailingAddress: string | null;
}

export async function getFooterSuggestions(projectId: string): Promise<FooterScrapeCandidates> {
  const res = await fetch(`${API_URL}/projects/${projectId}/brand-profile/footer-suggestions`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<FooterScrapeCandidates>(res);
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
