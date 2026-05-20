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

export type DraftGenerationStrategy =
  | 'per_user_sonnet'
  | 'per_user_haiku'
  | 'cohort_only'
  | 'cohort_with_opener';

export const DRAFT_GENERATION_STRATEGIES: readonly DraftGenerationStrategy[] = [
  'per_user_sonnet',
  'per_user_haiku',
  'cohort_only',
  'cohort_with_opener',
];

export interface BenchmarksByStrategy {
  range: BenchmarkRange;
  from: string;
  to: string;
  byStrategy: Record<DraftGenerationStrategy, Benchmarks>;
}

export async function getBenchmarksByStrategy(
  projectId: string,
  range: BenchmarkRange = '30d',
): Promise<BenchmarksByStrategy> {
  const res = await fetch(
    `${API_URL}/projects/${projectId}/benchmarks/by-strategy?range=${range}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
    },
  );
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
  const wrapped = (await res.json()) as { data: BenchmarksByStrategy };
  return wrapped.data;
}

export interface CostSummary {
  range: BenchmarkRange;
  from: string;
  to: string;
  draftsCount: number;
  /** USD × 1,000,000 (integer). Divide by 1e6 to render as `$X.XX`. */
  totalCostMicroUsd: number;
  medianCostMicroUsd: number | null;
  /** 0–1 float; null when no input tokens recorded. */
  cacheHitRatio: number | null;
  totalInputTokens: number;
  totalCachedInputTokens: number;
  totalOutputTokens: number;
  modelsUsed: string[];
}

export async function getCostSummary(
  projectId: string,
  range: BenchmarkRange = 'mtd',
): Promise<CostSummary> {
  const res = await fetch(`${API_URL}/projects/${projectId}/benchmarks/cost?range=${range}`, {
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
  const wrapped = (await res.json()) as { data: CostSummary };
  return wrapped.data;
}

// ── A/B subject-line summary ─────────────────────────────────────────────

export interface SubjectAbArm {
  sent: number;
  opened: number;
  bounced: number;
  total: number;
  /** 0–100 with 0.1 resolution, or null when sample is too thin. */
  openRate: number | null;
}

export interface SubjectAbSummary {
  range: BenchmarkRange;
  from: string;
  to: string;
  variantA: SubjectAbArm;
  variantB: SubjectAbArm;
  winner: 'A' | 'B' | 'tie' | null;
}

export async function getSubjectAbSummary(
  projectId: string,
  range: BenchmarkRange = '30d',
): Promise<SubjectAbSummary> {
  const res = await fetch(`${API_URL}/projects/${projectId}/benchmarks/subject-ab?range=${range}`, {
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
    if (errBody?.errors?.length) throw new Error(errBody.errors[0].message);
    throw new Error(`HTTP ${res.status}`);
  }
  const wrapped = (await res.json()) as { data: SubjectAbSummary };
  return wrapped.data;
}
