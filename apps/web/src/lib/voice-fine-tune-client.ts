/**
 * Client for /projects/:projectId/voice-fine-tune.
 * Mirrors the VoiceFineTuneProfile shape from the backend service.
 */
import { parseWebEnv } from './env';

// Lazy + try/catch so importing this module doesn't throw a ZodError
// in test environments that don't set VITE_API_URL. Mirrors the
// pattern used by every other client in this directory (users-client,
// settings-client, sequences-client, etc.). Without it, vitest's
// transitive module load of /projects/settings → VoiceFineTuneSection
// → this client → parseWebEnv throws at suite-setup time and breaks
// main.test.tsx.
function getApiUrl(): string {
  try {
    return parseWebEnv(import.meta.env).VITE_API_URL;
  } catch {
    const raw = (import.meta.env as Record<string, string | undefined>).VITE_API_URL;
    return raw ?? '';
  }
}

const API_URL = getApiUrl();

export interface VoiceFineTuneProfile {
  register: 'casual' | 'neutral' | 'formal';
  avgSentenceWords: number;
  openers: string[];
  signoffs: string[];
  idioms: string[];
  punctuation: {
    emDashHabit: 'low' | 'medium' | 'high';
    exclamationHabit: 'low' | 'medium' | 'high';
    parentheticalHabit: 'low' | 'medium' | 'high';
  };
  dosAndDonts: { dos: string[]; donts: string[] };
  summary: string;
}

export interface VoiceFineTuneState {
  profile: VoiceFineTuneProfile | null;
  sampleCount: number | null;
  analyzedAt: string | null;
}

interface ApiErrors {
  errors: Array<{ code: string; message: string }>;
}

function makeHeaders(): HeadersInit {
  return { 'Content-Type': 'application/json' };
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new Error(`HTTP ${res.status}`);
    }
    const e = body as ApiErrors;
    if (e?.errors?.length) throw new Error(e.errors[0].message);
    throw new Error(`HTTP ${res.status}`);
  }
  const wrapped = (await res.json()) as { data: T };
  return wrapped.data;
}

export async function getVoiceFineTune(projectId: string): Promise<VoiceFineTuneState> {
  const res = await fetch(`${API_URL}/projects/${projectId}/voice-fine-tune`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handle<VoiceFineTuneState>(res);
}

export interface VoiceSample {
  subject: string;
  body: string;
}

export async function uploadVoiceCorpus(
  projectId: string,
  samples: VoiceSample[],
): Promise<{ profile: VoiceFineTuneProfile; sampleCount: number; analyzedAt: string }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/voice-fine-tune`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify({ samples }),
  });
  return handle<{
    profile: VoiceFineTuneProfile;
    sampleCount: number;
    analyzedAt: string;
  }>(res);
}

export async function clearVoiceFineTune(projectId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/voice-fine-tune`, {
    method: 'DELETE',
    credentials: 'include',
    headers: makeHeaders(),
  });
  if (!res.ok && res.status !== 204) throw new Error(`HTTP ${res.status}`);
}

// CSV parser — keeps it dependency-free. Expects a header row with
// `subject` and `body` columns (case-insensitive). Skips blank lines.
// Returns an array even if the file is malformed; caller decides what to
// do with rows that fail the server-side Zod validation.
export function parseCsv(text: string): VoiceSample[] {
  const rows = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (rows.length < 2) return [];
  const header = parseCsvRow(rows[0]).map((h) => h.toLowerCase());
  const subjectIdx = header.indexOf('subject');
  const bodyIdx = header.indexOf('body');
  if (subjectIdx === -1 || bodyIdx === -1) return [];
  return rows.slice(1).map((line) => {
    const cells = parseCsvRow(line);
    return { subject: cells[subjectIdx] ?? '', body: cells[bodyIdx] ?? '' };
  });
}

// Minimal RFC4180-ish row parser — handles quoted fields with embedded
// commas and double-quote escapes. Not bulletproof but good enough for
// email exports from Gmail/Outlook/CSV builders.
function parseCsvRow(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') {
        inQuotes = false;
      } else {
        cur += c;
      }
    } else if (c === ',') {
      out.push(cur);
      cur = '';
    } else if (c === '"' && cur.length === 0) {
      inQuotes = true;
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}
