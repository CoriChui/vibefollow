/**
 * api-replies — typed REST client for reply draft actions.
 *
 * Mirrors the convention in drafts-client.ts / replies-client.ts.
 * JWT token read from localStorage; credentials included on every request.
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

// ── Shared types ─────────────────────────────────────────────────────────────

export type ReplyIntent =
  | 'interested'
  | 'objection'
  | 'question'
  | 'meeting_request'
  | 'unsubscribe_intent'
  | 'support_issue'
  | 'out_of_office'
  | 'other';

export type ReplyDraftStatus = 'pending' | 'approved' | 'skipped' | 'superseded';

export interface ReplyDraft {
  id: string;
  bodyText: string;
  bodyHtml: string | null;
  status: ReplyDraftStatus;
  generatedAt: string;
  approvedAt: string | null;
  providerMessageId: string | null;
}

export interface ExtractedData {
  meetingProposals?: string[];
  requestedFeatures?: string[];
  blockers?: string[];
  competitorMentions?: string[];
}

export interface Reply {
  id: string;
  projectId: string;
  trackedUserId: string;
  draftId: string | null;
  providerMessageId: string | null;
  inReplyTo: string | null;
  references: string | null;
  fromEmail: string;
  subject: string | null;
  bodyText: string;
  bodyHtml: string | null;
  headersRaw: Record<string, unknown>;
  state: 'received' | 'analysed' | 'failed';
  tone: 'positive' | 'neutral' | 'negative' | null;
  toneReasoning: string | null;
  intent: ReplyIntent | null;
  extractedData: ExtractedData | null;
  latestReplyDraft: ReplyDraft | null;
  analysedAt: string | null;
  receivedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaginationMeta {
  total: number;
  offset: number;
  limit: number;
}

export interface RepliesListResponse {
  data: Reply[];
  meta: { pagination: PaginationMeta };
}

export interface ReplyDetailResponse {
  reply: Reply;
  draftExcerpt: { id: string; subject: string | null; bodyExcerpt: string } | null;
  latestReplyDraft: ReplyDraft | null;
}

// ── Internals ─────────────────────────────────────────────────────────────────

interface ApiErrors {
  errors: Array<{ code: string; message: string; field?: string }>;
}

interface ApiEnvelope<T> {
  data: T;
}

function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

function makeHeaders(): Record<string, string> {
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

// ── List replies ──────────────────────────────────────────────────────────────

export async function listReplies(
  projectId: string,
  params: { tone?: string; intent?: string; offset?: number; limit?: number } = {},
): Promise<RepliesListResponse> {
  const qs = new URLSearchParams();
  if (params.tone !== undefined) qs.set('tone', params.tone);
  if (params.intent !== undefined) qs.set('intent', params.intent);
  if (params.offset !== undefined) qs.set('offset', String(params.offset));
  if (params.limit !== undefined) qs.set('limit', String(params.limit));

  const search = qs.toString();
  const url = `${API_URL}/projects/${projectId}/replies${search ? `?${search}` : ''}`;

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
    if (errBody?.errors?.length) throw new Error(errBody.errors[0].message);
    throw new Error(`HTTP ${res.status}`);
  }

  return res.json() as Promise<RepliesListResponse>;
}

// ── Get single reply ──────────────────────────────────────────────────────────

export async function getReply(projectId: string, replyId: string): Promise<ReplyDetailResponse> {
  const res = await fetch(`${API_URL}/projects/${projectId}/replies/${replyId}`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<ReplyDetailResponse>(res);
}

// ── Draft actions ─────────────────────────────────────────────────────────────

export async function approveReplyDraft(
  projectId: string,
  replyId: string,
  draftId: string,
): Promise<{ status: string }> {
  const res = await fetch(
    `${API_URL}/projects/${projectId}/replies/${replyId}/drafts/${draftId}/approve`,
    {
      method: 'POST',
      credentials: 'include',
      headers: makeHeaders(),
    },
  );
  return handleResponse<{ status: string }>(res);
}

export async function skipReplyDraft(
  projectId: string,
  replyId: string,
  draftId: string,
): Promise<{ status: string }> {
  const res = await fetch(
    `${API_URL}/projects/${projectId}/replies/${replyId}/drafts/${draftId}/skip`,
    {
      method: 'POST',
      credentials: 'include',
      headers: makeHeaders(),
    },
  );
  return handleResponse<{ status: string }>(res);
}

export async function editReplyDraft(
  projectId: string,
  replyId: string,
  draftId: string,
  bodyText: string,
): Promise<{ id: string; bodyText: string; status: string }> {
  const res = await fetch(
    `${API_URL}/projects/${projectId}/replies/${replyId}/drafts/${draftId}/edit`,
    {
      method: 'POST',
      credentials: 'include',
      headers: makeHeaders(),
      body: JSON.stringify({ bodyText }),
    },
  );
  return handleResponse<{ id: string; bodyText: string; status: string }>(res);
}

export async function regenerateReplyDraft(
  projectId: string,
  replyId: string,
): Promise<{ id: string; bodyText: string; status: string }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/replies/${replyId}/regenerate`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<{ id: string; bodyText: string; status: string }>(res);
}
