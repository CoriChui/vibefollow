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

// `kind` is a free-form string in the API response — the AI
// narration layer proposes its own kebab-case slugs alongside the
// three deterministic ones. We keep the union for documentation but
// widen it to `string` so unknown slugs round-trip cleanly.
export type InsightKind = 'drafts_bouncing' | 'dkim_blocking' | 'rules_no_matches' | (string & {});
export type InsightSeverity = 'urgent' | 'recommendation' | 'observation';

export type InsightAction =
  | { kind: 'route'; label: string; route: string }
  | { kind: 'chat'; label: string; prompt: string };

export interface Insight {
  id: string;
  kind: InsightKind;
  severity: InsightSeverity;
  title: string;
  body: string;
  action: InsightAction | null;
  generatedAt: string;
}

interface Envelope<T> {
  data: T;
}

function makeHeaders(): HeadersInit {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

export async function listInsights(projectId: string): Promise<Insight[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/insights`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const body = (await res.json()) as Envelope<Insight[]>;
  return body.data;
}
