import { STANDARD_EVENT_NAMES } from '@ai-revenue-manager/shared';

// ── Public types ───────────────────────────────────────────────────────────────

export interface AIFollowupsOptions {
  /** Bearer token for Authorization header */
  apiKey: string;
  /** Base URL (no trailing slash). Defaults to 'https://api.aifollowups.com'. */
  baseUrl?: string;
  /** Injectable fetch implementation (useful in tests). Defaults to global fetch. */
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

// ── Error class ────────────────────────────────────────────────────────────────

export class AIFollowupsError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'AIFollowupsError';
  }
}

// ── Internal error envelope ────────────────────────────────────────────────────

interface ErrorEnvelope {
  errors?: Array<{ code: string; message: string; field?: string }>;
}

// ── UsersAPI ──────────────────────────────────────────────────────────────────

/**
 * Typed helpers for the 8 standard lifecycle event names.
 * Each method calls `arm.track()` with the canonical name imported from
 * `@ai-revenue-manager/shared` — the SDK and lifecycle engine can never drift.
 */
export class UsersAPI {
  constructor(private readonly parent: AIFollowups) {}

  /** Emits `user_signed_up` */
  async signedUp(userId: string, properties?: { plan?: string; source?: string }): Promise<void> {
    await this.parent.track(userId, STANDARD_EVENT_NAMES[0], properties);
  }

  /** Emits `trial_started` */
  async trialStarted(userId: string, properties?: { trialDays?: number }): Promise<void> {
    await this.parent.track(userId, STANDARD_EVENT_NAMES[1], properties);
  }

  /** Emits `feature_used` */
  async featureUsed(
    userId: string,
    properties: { feature: string; count?: number },
  ): Promise<void> {
    await this.parent.track(userId, STANDARD_EVENT_NAMES[2], properties);
  }

  /** Emits `onboarding_step` */
  async onboardingStep(
    userId: string,
    properties: { step: string; completed?: boolean },
  ): Promise<void> {
    await this.parent.track(userId, STANDARD_EVENT_NAMES[3], properties);
  }

  /**
   * Emits `subscription_changed`.
   *
   * `interval` is denormalized onto the user row by the backend so audience
   * filters like "all yearly subscribers" can be answered without scanning
   * event JSON. `mrr` should be in cents (e.g. 9900 = $99/mo).
   */
  async subscriptionChanged(
    userId: string,
    properties: {
      from?: string;
      to: string;
      interval?: 'monthly' | 'yearly' | 'lifetime';
      mrr?: number;
    },
  ): Promise<void> {
    await this.parent.track(userId, STANDARD_EVENT_NAMES[4], properties);
  }

  /**
   * Emits `subscription_cancelled` — flips the user to the `cancelled` lifecycle
   * stage (active-but-departing). Distinct from `churned` (truly gone after
   * grace period). Use when the founder has clicked Cancel but still has access.
   */
  async subscriptionCancelled(
    userId: string,
    properties?: { reason?: string; effectiveAt?: string },
  ): Promise<void> {
    await this.parent.track(userId, STANDARD_EVENT_NAMES[5], properties);
  }

  /** Emits `payment_failed` */
  async paymentFailed(userId: string, properties?: { reason?: string }): Promise<void> {
    await this.parent.track(userId, STANDARD_EVENT_NAMES[6], properties);
  }

  /** Emits `trial_expiring` */
  async trialExpiring(userId: string, properties: { daysLeft: number }): Promise<void> {
    await this.parent.track(userId, STANDARD_EVENT_NAMES[7], properties);
  }

  /** Emits `user_invited` */
  async userInvited(userId: string, properties: { invitedEmail: string }): Promise<void> {
    await this.parent.track(userId, STANDARD_EVENT_NAMES[8], properties);
  }
}

// ── AIFollowups ───────────────────────────────────────────────────────────────

export class AIFollowups {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  /** Typed helpers for all 8 standard lifecycle events. */
  readonly users: UsersAPI;

  constructor(options: AIFollowupsOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? 'https://api.aifollowups.com').replace(/\/$/, '');
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.users = new UsersAPI(this);
  }

  // ── Private helpers ─────────────────────────────────────────────────────────

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.apiKey}`,
    };
  }

  private async assertOk(res: Response): Promise<void> {
    if (res.ok) return;
    let envelope: ErrorEnvelope = {};
    try {
      envelope = (await res.json()) as ErrorEnvelope;
    } catch {
      // Body is not JSON — fall through to generic message
    }
    const message =
      envelope?.errors?.map((e) => (e.field ? `${e.field}: ${e.message}` : e.message)).join('; ') ??
      `HTTP ${res.status}`;
    throw new AIFollowupsError(message, res.status);
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  /**
   * Generic event tracking. Accepts any event name (including standard names —
   * mirrors Segment/Mixpanel behaviour; reserved-name routing is an API concern).
   * For the 8 standard events, prefer `arm.users.<method>()` to get TypeScript
   * autocomplete and protection against name typos.
   */
  async track(
    userId: string,
    eventName: string,
    properties?: Record<string, unknown>,
  ): Promise<void> {
    const res = await this.fetchImpl(`${this.baseUrl}/api/v1/events`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        external_user_id: userId,
        name: eventName,
        properties: properties ?? {},
      }),
    });
    await this.assertOk(res);
  }

  /**
   * Upsert a user and their traits. Wraps `POST /v1/users`.
   */
  async identify(userId: string, traits: IdentifyTraits): Promise<void> {
    const { email, name, plan, signupDate, company, role, ...rest } = traits;
    const res = await this.fetchImpl(`${this.baseUrl}/api/v1/users`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        external_user_id: userId,
        email,
        traits: { name, plan, signupDate, company, role, ...rest },
      }),
    });
    await this.assertOk(res);
  }
}
