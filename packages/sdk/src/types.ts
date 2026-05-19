// ── Public types ──────────────────────────────────────────────────────────

export interface VibeFollowOptions {
  /** API key — sk_live_… or sk_test_… */
  apiKey: string;
  /** Base URL. Defaults to 'https://api.vibefollow.com'. */
  baseUrl?: string;
  /** Per-request timeout in ms. Defaults to 10000 (10s). */
  timeoutMs?: number;
  /** Max retries on 429/5xx/network. Defaults to 2. */
  maxRetries?: number;
  /** Injectable fetch (testing, edge runtimes). Defaults to globalThis.fetch. */
  fetchImpl?: typeof fetch;
}

export interface IdentifyTraits {
  email?: string;
  name?: string;
  plan?: string;
  signupDate?: string;
  company?: string;
  role?: string;
  [k: string]: unknown;
}

export type EventProperties = Record<string, unknown>;

/**
 * Canonical 10 lifecycle event names. Inlined from
 * @ai-revenue-manager/shared at SDK build time (see §2 Option A of the plan).
 * The backend's STANDARD_EVENT_NAMES is the source of truth; this copy is
 * committed alongside and validated by the API's zod schema on receive.
 */
export const STANDARD_EVENT_NAMES = [
  'user_signed_up',
  'trial_started',
  'feature_used',
  'onboarding_step',
  'subscription_changed',
  'subscription_cancelled',
  'payment_failed',
  'trial_expiring',
  'user_invited',
  'usage_threshold_reached',
] as const;
export type StandardEventName = (typeof STANDARD_EVENT_NAMES)[number];

// ── Webhook event union — see §6 of the plan for the full payload spec ────

export type WebhookEvent =
  | EmailOpenedEvent
  | EmailClickedEvent
  | EmailBouncedEvent
  | EmailRepliedEvent
  | EmailUnsubscribedEvent;

export interface EmailOpenedEvent {
  type: 'email.opened';
  /** Event id — idempotent. */
  id: string;
  /** Unix seconds. */
  created: number;
  data: {
    draftId: string;
    projectId: string;
    externalUserId: string;
    /** Postmark message id. */
    messageId: string;
    /** ISO 8601 timestamp. */
    openedAt: string;
  };
}

export interface EmailClickedEvent {
  type: 'email.clicked';
  id: string;
  created: number;
  data: {
    draftId: string;
    projectId: string;
    externalUserId: string;
    messageId: string;
    url: string;
    clickedAt: string;
  };
}

export interface EmailBouncedEvent {
  type: 'email.bounced';
  id: string;
  created: number;
  data: {
    draftId: string;
    projectId: string;
    externalUserId: string;
    messageId: string;
    bounceType: 'hard' | 'soft' | 'transient' | 'complaint' | 'unknown';
    reason?: string;
    bouncedAt: string;
  };
}

export interface EmailRepliedEvent {
  type: 'email.replied';
  id: string;
  created: number;
  data: {
    draftId: string;
    projectId: string;
    externalUserId: string;
    messageId: string;
    /** Plain text reply body. */
    replyBody: string;
    tone: 'positive' | 'neutral' | 'negative' | 'unsubscribe_request';
    receivedAt: string;
  };
}

export interface EmailUnsubscribedEvent {
  type: 'email.unsubscribed';
  id: string;
  created: number;
  data: {
    projectId: string;
    externalUserId: string;
    email: string;
    source: 'one_click' | 'reply_request' | 'manual';
    unsubscribedAt: string;
  };
}
