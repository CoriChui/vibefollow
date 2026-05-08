/**
 * Client for the /benchmarks endpoint. Mirrors the BenchmarksResult shape
 * from services/api/src/modules/benchmarks/benchmarks.service.ts.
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

export type BenchmarkRange = 'mtd' | '7d' | '30d' | '90d';

export interface Benchmarks {
  range: BenchmarkRange;
  from: string;
  to: string;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  complained: number;
  replied: number;
  uniqueRecipients: number;
  conversions: number;
  deliverabilityRate: number | null;
  bounceRate: number | null;
  complaintRate: number | null;
  openRate: number | null;
  clickRate: number | null;
  replyRate: number | null;
  conversionRate: number | null;
}

interface ApiErrors {
  errors: Array<{ code: string; message: string; field?: string }>;
}

export async function getBenchmarks(
  projectId: string,
  range: BenchmarkRange = '30d',
): Promise<Benchmarks> {
  const res = await fetch(`${API_URL}/projects/${projectId}/benchmarks?range=${range}`, {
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
  const wrapped = (await res.json()) as { data: Benchmarks };
  return wrapped.data;
}
