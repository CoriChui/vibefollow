/**
 * API client for brand-profile endpoints.
 * Follows the same pattern as settings-client.ts and onboarding-client.ts.
 * No new dependencies — uses the same fetch / localStorage token convention.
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

export interface BrandPalette {
  primary: string;
  secondary: string;
  accent: string;
  neutral: string;
}

export interface BrandTypography {
  display?: string;
  body?: string;
  mono?: string;
}

export interface BrandVoiceTokens {
  tone: string[];
  voiceSamples: string[];
}

export interface BrandImageHints {
  hero?: 'photo' | 'illustration' | 'abstract';
}

export type BrandVibe = 'minimal' | 'branded_card' | 'editorial' | 'plain';

export interface BrandProfile {
  id: string;
  projectId: string;
  capturedVersion: number;
  palette: BrandPalette;
  typography: BrandTypography;
  voiceTokens: BrandVoiceTokens;
  vibe: BrandVibe;
  imageHints: BrandImageHints;
  capturedFromUrl: string | null;
  capturedAt: string | null;
  triggeredBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface BrandProfileResponse {
  active: BrandProfile | null;
  history: BrandProfile[];
}

export interface BrandProfilePatch {
  palette?: Partial<BrandPalette>;
  typography?: Partial<BrandTypography>;
  voiceTokens?: Partial<BrandVoiceTokens>;
  vibe?: BrandVibe;
  imageHints?: BrandImageHints;
}

// ── API functions ─────────────────────────────────────────────────────────────

export async function getBrandProfile(projectId: string): Promise<BrandProfileResponse> {
  const res = await fetch(`${API_URL}/projects/${projectId}/brand-profile`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<BrandProfileResponse>(res);
}

export async function recaptureBrandProfile(
  projectId: string,
  body: { url?: string },
): Promise<BrandProfile> {
  const res = await fetch(`${API_URL}/projects/${projectId}/brand-profile/recapture`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(body),
  });
  return handleResponse<BrandProfile>(res);
}

export async function updateBrandProfile(
  projectId: string,
  patch: BrandProfilePatch,
): Promise<BrandProfile> {
  const res = await fetch(`${API_URL}/projects/${projectId}/brand-profile`, {
    method: 'PATCH',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(patch),
  });
  return handleResponse<BrandProfile>(res);
}
