/**
 * event-summary-client.ts
 *
 * REST client for the aggregated received-events surface.
 *   GET /api/projects/:projectId/onboarding/events-summary
 *
 * Pairs with TRIGGER_RULE_DESCRIPTIONS + STANDARD_EVENT_NAMES from
 * `@ai-revenue-manager/shared` to drive the trigger-rules settings
 * "Received events" panel. Pattern mirrors trigger-rules-client.ts.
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

interface ApiEnvelope<T> {
  data: T;
}

interface ApiErrors {
  errors: Array<{ code: string; message: string }>;
}

function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

function authHeaders(): HeadersInit {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export type EventMatchStatus = 'standard' | 'near-miss' | 'custom';

export interface EventSummaryRow {
  /** Distinct event name as the customer's backend sent it. */
  name: string;
  /** Count of `Event` rows with this name for the project. */
  count: number;
  /** Most recent `Event.receivedAt` for this name, ISO-8601 UTC. */
  lastSeenAt: string;
  /**
   * Levenshtein-classified status:
   *   standard  — exact match against STANDARD_EVENT_NAMES
   *   near-miss — distance ≤ 2 to some standard name (likely typo)
   *   custom    — everything else (founder's own event taxonomy)
   */
  matchStatus: EventMatchStatus;
  /** When `matchStatus === 'near-miss'`, the closest standard name. */
  nearMissTo?: string;
}

export async function listEventSummary(projectId: string): Promise<EventSummaryRow[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/onboarding/events-summary`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders(),
  });
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const errors = (body as ApiErrors | null)?.errors;
    const code = errors?.[0]?.code ?? `http_${res.status}`;
    const message = errors?.[0]?.message ?? res.statusText;
    throw new Error(`${code}: ${message}`);
  }
  const envelope = (await res.json()) as ApiEnvelope<{ events: EventSummaryRow[] }>;
  return envelope.data.events;
}
