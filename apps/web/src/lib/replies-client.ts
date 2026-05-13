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

export interface ReplyDraftSummary {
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

/** Local Reply type — mirrors the API shape without importing api types. */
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
  latestReplyDraft: ReplyDraftSummary | null;
  analysedAt: string | null;
  receivedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface DraftExcerpt {
  id: string;
  subject: string | null;
  bodyExcerpt: string;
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
  draftExcerpt: DraftExcerpt | null;
  latestReplyDraft: ReplyDraftSummary | null;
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

export async function listReplies(
  projectId: string,
  opts: {
    tone?: string;
    intent?: string;
    /** Case-insensitive substring match against fromEmail / subject / bodyText. */
    search?: string;
    offset?: number;
    limit?: number;
  } = {},
): Promise<RepliesListResponse> {
  const params = new URLSearchParams();
  if (opts.tone !== undefined) params.set('tone', opts.tone);
  if (opts.intent !== undefined) params.set('intent', opts.intent);
  if (opts.search !== undefined && opts.search.trim().length > 0) {
    params.set('search', opts.search.trim());
  }
  if (opts.offset !== undefined) params.set('offset', String(opts.offset));
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));

  const qs = params.toString();
  const url = `${API_URL}/projects/${projectId}/replies${qs ? `?${qs}` : ''}`;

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

  return res.json() as Promise<RepliesListResponse>;
}

export async function getReply(projectId: string, replyId: string): Promise<ReplyDetailResponse> {
  const res = await fetch(`${API_URL}/projects/${projectId}/replies/${replyId}`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<ReplyDetailResponse>(res);
}
