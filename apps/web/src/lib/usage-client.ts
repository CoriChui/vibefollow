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

/** Monthly usage rollup returned by GET /api/projects/:id/usage.
 *  Field names match the backend's `MonthlyUsageRollup` shape and the
 *  Prisma `monthly_usages` table columns one-to-one. */
export interface MonthlyUsage {
  id: string | null;
  projectId: string;
  yearMonth: string;
  emailsSent: number;
  draftsQueued: number;
  repliesReceived: number;
  recomputedAt: string | null;
  /** Sender quality counts and rates, computed live by the backend on each call. */
  senderQuality: {
    bouncedCount: number;
    complainedCount: number;
    /** 0–1; multiply by 100 for %. */
    bounceRate: number;
    complaintRate: number;
  };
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

export async function getMonthlyUsage(
  projectId: string,
  yearMonth?: string,
): Promise<MonthlyUsage> {
  const params = new URLSearchParams();
  if (yearMonth !== undefined) params.set('yearMonth', yearMonth);

  const qs = params.toString();
  const url = `${API_URL}/projects/${projectId}/usage${qs ? `?${qs}` : ''}`;

  const res = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<MonthlyUsage>(res);
}
