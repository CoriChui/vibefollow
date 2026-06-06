/**
 * Client for the onboarding starter-emails endpoints (services/api onboarding-starter).
 * GET  /projects/:id/onboarding/starter-emails  → { data: { items: StarterEmail[] } }
 * POST /projects/:id/onboarding/send-sample     → { data: { ok: boolean; messageId?: string } }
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

export type StarterMoment = 'welcome' | 'onboarding_stall' | 'trial_expiring';
export type StarterStatus = 'pending' | 'ready' | 'failed';

export interface StarterEmail {
  id: string;
  moment: StarterMoment;
  status: StarterStatus;
  subjectSamples: string[];
  html: string;
  text: string;
  isFallback: boolean;
}

interface ApiErrors {
  errors: Array<{ code: string; message: string; field?: string }>;
}

export async function getStarterEmails(projectId: string): Promise<StarterEmail[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/onboarding/starter-emails`, {
    method: 'GET',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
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
  const wrapped = (await res.json()) as { data: { items: StarterEmail[] } };
  return wrapped.data.items;
}

export async function sendStarterSample(
  projectId: string,
  moment: StarterMoment,
): Promise<{ ok: boolean; messageId?: string }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/onboarding/send-sample`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ moment }),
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
  const wrapped = (await res.json()) as { data: { ok: boolean; messageId?: string } };
  return wrapped.data;
}
