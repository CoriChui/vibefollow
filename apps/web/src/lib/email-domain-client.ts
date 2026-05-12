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

export type DomainStatus = 'pending_dns' | 'trial_active' | 'verified' | 'verification_failed';

export interface EmailDomain {
  id: string;
  name: string;
  dkimHost: string;
  dkimTextValue: string;
  returnPathHost: string;
  returnPathCNAMEValue: string;
  dkimVerified: boolean;
  transientSendActive: boolean;
  status: DomainStatus;
  recommendedDmarcTxt: string;
}

interface ApiErrors {
  errors: Array<{ code: string; message: string; field?: string }>;
}

interface ApiEnvelope<T> {
  data: T;
}

/** Raw shape returned by the backend before our normalisation */
interface RawDomainResponse {
  domain: {
    id: string;
    name: string;
    dkimHost: string | null;
    dkimTextValue: string | null;
    returnPathCnameValue: string | null;
    dkimVerified: boolean;
    transientSendActive: boolean;
    status: DomainStatus;
  };
  dnsRecords: {
    dkimHost: string;
    dkimTextValue: string;
    returnPathCnameValue: string;
    recommendedDmarcTxt: string;
  };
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

async function handleApiError(res: Response): Promise<never> {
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

function normalise(raw: RawDomainResponse): EmailDomain {
  return {
    id: raw.domain.id,
    name: raw.domain.name,
    dkimHost: raw.dnsRecords.dkimHost,
    dkimTextValue: raw.dnsRecords.dkimTextValue,
    returnPathHost: `pm-bounces.${raw.domain.name}`,
    returnPathCNAMEValue: raw.dnsRecords.returnPathCnameValue,
    dkimVerified: raw.domain.dkimVerified,
    transientSendActive: raw.domain.transientSendActive,
    status: raw.domain.status,
    recommendedDmarcTxt: raw.dnsRecords.recommendedDmarcTxt,
  };
}

/**
 * Founder-triggered DKIM recheck. Enqueues an immediate Postmark verify
 * call; the polling worker updates the Domain row in the background. The
 * UI should re-fetch `get(projectId)` after a few seconds to pick up the
 * new state.
 */
export async function recheck(projectId: string): Promise<{ enqueued: boolean }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/email-domain/recheck`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  if (!res.ok) {
    await handleApiError(res);
  }
  const envelope = (await res.json()) as ApiEnvelope<{ enqueued: boolean }>;
  return envelope.data;
}

/**
 * Re-validate an already-verified domain against Postmark's current state.
 * Called by the wizard on mount of the post-verify screens. The backend flips
 * `dkimVerified` back to `false` when Postmark reports DKIM no longer validates
 * (e.g. founder removed the DNS records); a subsequent `get()` returns the
 * fresh row. No-ops on transient Postmark failures.
 */
export async function revalidate(projectId: string): Promise<{ stillVerified: boolean }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/email-domain/revalidate`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  if (!res.ok) {
    await handleApiError(res);
  }
  const envelope = (await res.json()) as ApiEnvelope<{ stillVerified: boolean }>;
  return envelope.data;
}

/**
 * Register a new sending domain for the project.
 * Throws a structured Error on 4xx / 5xx.
 */
export async function register(projectId: string, body: { domain: string }): Promise<EmailDomain> {
  const res = await fetch(`${API_URL}/projects/${projectId}/email-domain`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    await handleApiError(res);
  }

  const envelope = (await res.json()) as ApiEnvelope<RawDomainResponse>;
  return normalise(envelope.data);
}

/**
 * Fetch the current domain status for a project.
 * Returns null when no domain has been registered (404).
 */
export async function get(projectId: string): Promise<EmailDomain | null> {
  const res = await fetch(`${API_URL}/projects/${projectId}/email-domain`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });

  if (res.status === 404) {
    return null;
  }

  if (!res.ok) {
    await handleApiError(res);
  }

  const envelope = (await res.json()) as ApiEnvelope<RawDomainResponse>;
  return normalise(envelope.data);
}
