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

export interface RecentEvent {
  id: string;
  name: string;
  properties: Record<string, unknown>;
  receivedAt: string;
  userId: string;
  matchStatus: 'standard' | 'near-miss' | 'custom';
  nearMissTo?: string;
}

interface RecentEventsEnvelope {
  data: {
    events: RecentEvent[];
  };
}

/**
 * Fetch the last `limit` events for a project from the live-verification endpoint.
 * GET /api/projects/:projectId/onboarding/recent-events?limit=<n>
 */
export async function listRecentEvents(projectId: string, limit = 20): Promise<RecentEvent[]> {
  const res = await fetch(
    `${API_URL}/projects/${projectId}/onboarding/recent-events?limit=${limit}`,
    {
      credentials: 'include',
      headers: makeHeaders(),
    },
  );
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const body = (await res.json()) as RecentEventsEnvelope;
  return body.data.events;
}
