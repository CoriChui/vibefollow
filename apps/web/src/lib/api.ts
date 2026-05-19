/**
 * Unified API client for MCP keys and agent actions.
 * Follows the same pattern as settings-client.ts and onboarding-client.ts.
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

// ── MCP key types ─────────────────────────────────────────────────────────────

export interface McpKey {
  id: string;
  name: string;
  last4: string;
  keyType: string;
  scopes: string[];
  status: string;
  lastUsedAt: string | null;
  createdAt: string;
  revokedAt: string | null;
}

export interface IssuedMcpKey {
  id: string;
  plaintext: string;
  last4: string;
  name: string;
  scopes: string[];
  keyType: string;
  createdAt: string;
  status: string;
}

// ── Agent action types ────────────────────────────────────────────────────────

export interface AgentAction {
  id: string;
  toolName: string;
  createdAt: string;
  status: string;
  apiKeyName: string;
  ipAddress: string | null;
}

// ── MCP key API ───────────────────────────────────────────────────────────────

export async function listMcpKeys(projectId: string): Promise<{ keys: McpKey[] }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/mcp-keys`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  const data = await handleResponse<McpKey[]>(res);
  return { keys: data };
}

export async function issueMcpKey(
  projectId: string,
  body: { name: string; scopes?: string[] },
): Promise<IssuedMcpKey> {
  const res = await fetch(`${API_URL}/projects/${projectId}/mcp-keys`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(body),
  });
  return handleResponse<IssuedMcpKey>(res);
}

export async function revokeMcpKey(projectId: string, keyId: string): Promise<void> {
  const res = await fetch(`${API_URL}/projects/${projectId}/mcp-keys/${keyId}`, {
    method: 'DELETE',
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
}

// ── Billing overview API ──────────────────────────────────────────────────────

export interface BillingOverviewRow {
  projectId: string;
  projectName: string;
  status: string;
  yearMonth: string;
  activeNurturedUsers: number;
  emailsSent: number;
}

export interface BillingOverview {
  founder: {
    plan: 'trial' | 'startup' | 'growing' | 'scale' | 'enterprise';
    planExpiresAt: string | null;
    planAnniversary: string | null;
    trialDaysLeft: number | null;
    activeNurturedUsersLimit: number | null;
    projectsLimit: number | null;
    activeNurturedUsersTotal: number;
    usagePercent: number | null;
    cancelAtPeriodEnd: boolean;
    currentPeriodEnd: string | null;
    subscriptionStatus: string | null;
    hasStripeCustomer: boolean;
  };
  projects: BillingOverviewRow[];
}

export async function getBillingOverview(): Promise<BillingOverview> {
  const res = await fetch(`${API_URL}/projects/billing-overview`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<BillingOverview>(res);
}

// ── Stripe Checkout + Cancel ──────────────────────────────────────────────────

export async function createCheckoutSession(input: {
  plan: 'startup' | 'growing' | 'scale';
  interval: 'monthly' | 'annual';
}): Promise<{ url: string }> {
  const res = await fetch(`${API_URL}/billing/checkout`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(input),
  });
  return handleResponse<{ url: string }>(res);
}

export async function cancelSubscription(): Promise<{
  cancelAtPeriodEnd: true;
  currentPeriodEnd: string | null;
}> {
  const res = await fetch(`${API_URL}/billing/cancel`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<{ cancelAtPeriodEnd: true; currentPeriodEnd: string | null }>(res);
}

export async function reactivateSubscription(): Promise<{ cancelAtPeriodEnd: false }> {
  const res = await fetch(`${API_URL}/billing/reactivate`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<{ cancelAtPeriodEnd: false }>(res);
}

export async function getCustomerPortalUrl(): Promise<{ url: string }> {
  const res = await fetch(`${API_URL}/billing/portal`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<{ url: string }>(res);
}

// ── Admin: COGS ──────────────────────────────────────────────────────────────

export interface CogsRow {
  founderId: string;
  founderEmail: string;
  founderName: string | null;
  plan: 'trial' | 'startup' | 'growing' | 'scale' | 'enterprise';
  mrrUsd: number | null;
  costUsd: number;
  costBreakdownUsd: { drafts: number; cohortDrafts: number; chat: number };
  activeNurturedUsers: number;
  grossMarginUsd: number | null;
  grossMarginPercent: number | null;
}

export interface CogsSummary {
  yearMonth: string;
  rows: CogsRow[];
  totals: {
    mrrUsd: number;
    costUsd: number;
    grossMarginUsd: number;
    grossMarginPercent: number | null;
  };
}

export async function getCogs(yearMonth?: string): Promise<CogsSummary> {
  const qs = yearMonth ? `?yearMonth=${encodeURIComponent(yearMonth)}` : '';
  const res = await fetch(`${API_URL}/admin/cogs${qs}`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<CogsSummary>(res);
}

// ── Agent actions API ─────────────────────────────────────────────────────────

export async function listAgentActions(
  projectId: string,
  opts?: { surface?: string; limit?: number },
): Promise<{ actions: AgentAction[] }> {
  const params = new URLSearchParams();
  if (opts?.surface) params.set('surface', opts.surface);
  if (opts?.limit != null) params.set('limit', String(opts.limit));
  const qs = params.toString() ? `?${params.toString()}` : '';

  const res = await fetch(`${API_URL}/projects/${projectId}/agent-actions${qs}`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<{ actions: AgentAction[] }>(res);
}
