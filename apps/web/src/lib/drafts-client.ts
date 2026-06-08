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

// Re-use the canonical ReplyIntent union from api-replies.ts so the dashboard
// IntentChip catalogue stays in lockstep with the /replies page. ReplyTone is
// inlined locally — it's a 3-value union not worth crossing files for.
import type { ReplyIntent } from './api-replies';

export type ReplyTone = 'positive' | 'neutral' | 'negative';
export type { ReplyIntent };

/** Reply lifecycle state (mirrors backend ReplyState enum). */
export type DraftReplyState = 'received' | 'analysed' | 'failed';

/** Snapshot of the most recent reply attached to a draft. */
export interface DraftLatestReply {
  id: string;
  tone: ReplyTone | null;
  intent: ReplyIntent | null;
  state: DraftReplyState;
  receivedAt: string;
}

/** Local Draft type — mirrors the API shape without importing api types. */
export interface Draft {
  id: string;
  projectId: string;
  trackedUserId: string;
  triggerRule: string;
  status:
    | 'pending'
    | 'approved'
    | 'edited'
    | 'auto_sent'
    | 'postponed'
    | 'skipped'
    | 'escalated'
    | 'expired';
  subject: string;
  bodyHtml: string;
  bodyText: string;
  ctaText: string | null;
  ctaUrl: string | null;
  reasoning: string | null;
  confidence: number | null;
  escalateToHuman: boolean;
  /**
   * Structured escalation slug — one of `model_self_escalated |
   * low_confidence | topic_not_in_kb | negative_reply_history |
   * churn_signal | user_asked_for_human`. Pre-2026-05-25 rows may still
   * carry freeform LLM text; the queue's `normalizeEscalationReason`
   * bucket helper handles both.
   */
  escalationReason: string | null;
  /**
   * Free-form rationale the model emitted alongside a self-escalation
   * (capped to 500 chars). Rendered inline in the "AI flagged" banner
   * when present. Null when the escalation came from a non-self path
   * (low_confidence, topic_not_in_kb, etc.) or for legacy rows.
   */
  escalationNotes?: string | null;
  deadlineAt: string;
  sentAt: string | null;
  editedAt: string | null;
  postponedAt: string | null;
  skippedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Cohort linkage — when the project's draft-generation strategy is
   * `cohort_only` or `cohort_with_opener`, every per-recipient Draft derived
   * from one cohort body shares the same `cohortDraftId`. Null/undefined for
   * drafts produced by `per_user_sonnet` / `per_user_haiku` strategies.
   * Used by the queue to collapse N per-recipient rows into one cohort card.
   */
  cohortDraftId?: string | null;
  /**
   * Recipient's IANA timezone, flattened from the joined TrackedUser. Used
   * by the queue's compact recipient row to surface a "in quiet hours
   * (Asia/Almaty)" hint when the deadline-cron deferred a send. Null when
   * the user signed up without a tz (geoip not yet resolved).
   */
  trackedUserTimezone?: string | null;
  /** Recipient email — surfaced on the queue row as a secondary identity
   *  line. Null when the customer's events API payload omitted it. */
  trackedUserEmail?: string | null;
  /**
   * Last definite provider-rejection code (e.g. "inactive_recipient",
   * "provider_auth", "provider_rejected"). Written by the backend's
   * SendOrchestrator compensation path. Drives the inline error hint in
   * the cluster recipient row. Cleared on successful send.
   */
  lastSendFailureCode?: string | null;
  lastSendFailureAt?: string | null;
  /** Most recent inbound reply for this draft, or null/undefined if none has arrived. */
  latestReply?: DraftLatestReply | null;
}

export interface PaginationMeta {
  total: number;
  offset: number;
  limit: number;
}

export interface DraftsListResponse {
  data: Draft[];
  meta: { pagination: PaginationMeta };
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

export async function listDrafts(
  projectId: string,
  opts: { status?: string; offset?: number; limit?: number } = {},
): Promise<DraftsListResponse> {
  const params = new URLSearchParams();
  if (opts.status !== undefined) params.set('status', opts.status);
  if (opts.offset !== undefined) params.set('offset', String(opts.offset));
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));

  const qs = params.toString();
  const url = `${API_URL}/projects/${projectId}/drafts${qs ? `?${qs}` : ''}`;

  const res = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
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

  return res.json() as Promise<DraftsListResponse>;
}

/**
 * Per-status draft counts for a project. Queue page calls this on mount so
 * every tab badge can render its count in one round-trip instead of forcing
 * the founder to click into each tab. Response is an exhaustive map across
 * every DraftStatus value — statuses with zero rows are returned as `0`.
 */
export async function listDraftCounts(projectId: string): Promise<Record<string, number>> {
  const res = await fetch(`${API_URL}/projects/${projectId}/drafts/counts`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<Record<string, number>>(res);
}

export interface ClusterCount {
  triggerRule: string;
  status: string;
  count: number;
}

/**
 * Per (triggerRule, status) counts — the true cohort total behind each queue
 * cluster card, independent of pagination. Backed by
 * GET /projects/:projectId/drafts/cluster-counts.
 */
export async function listClusterCounts(projectId: string): Promise<ClusterCount[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/drafts/cluster-counts`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<ClusterCount[]>(res);
}

export async function approveDraft(draftId: string): Promise<Draft> {
  const res = await fetch(`${API_URL}/drafts/${draftId}/approve`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<Draft>(res);
}

export async function editDraft(
  draftId: string,
  body: {
    subject?: string;
    bodyHtml?: string;
    bodyText?: string;
    ctaText?: string;
    ctaUrl?: string;
  },
): Promise<Draft> {
  const res = await fetch(`${API_URL}/drafts/${draftId}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(body),
  });
  return handleResponse<Draft>(res);
}

export async function postponeDraft(
  draftId: string,
  hours: 1 | 2 | 3 | 4 | 8 | 24,
): Promise<Draft> {
  const res = await fetch(`${API_URL}/drafts/${draftId}/postpone`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify({ hours }),
  });
  return handleResponse<Draft>(res);
}

export async function skipDraft(draftId: string): Promise<Draft> {
  const res = await fetch(`${API_URL}/drafts/${draftId}/skip`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<Draft>(res);
}
