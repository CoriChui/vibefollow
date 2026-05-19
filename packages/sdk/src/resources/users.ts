import type { HttpClient } from '../client.js';
import { STANDARD_EVENT_NAMES } from '../types.js';
import type { EventProperties, IdentifyTraits } from '../types.js';

/**
 * Typed helpers for the 10 standard lifecycle event names plus `identify`.
 *
 * Each lifecycle method emits the canonical event name from
 * `STANDARD_EVENT_NAMES` — the SDK and lifecycle engine can never drift
 * because both read from the same inlined list (see plan §2 Option A).
 */
export class UsersAPI {
  constructor(private readonly http: HttpClient) {}

  /** Upsert a user and their traits. Wraps `POST /api/v1/users`. */
  async identify(userId: string, traits: IdentifyTraits): Promise<void> {
    const { email, name, plan, signupDate, company, role, ...rest } = traits;
    await this.http.request({
      method: 'POST',
      path: '/api/v1/users',
      body: {
        external_user_id: userId,
        email,
        traits: { name, plan, signupDate, company, role, ...rest },
      },
    });
  }

  /** Emits `user_signed_up`. */
  async signedUp(userId: string, properties?: { plan?: string; source?: string }): Promise<void> {
    await this.emit(userId, STANDARD_EVENT_NAMES[0], properties);
  }

  /** Emits `trial_started`. */
  async trialStarted(userId: string, properties?: { trialDays?: number }): Promise<void> {
    await this.emit(userId, STANDARD_EVENT_NAMES[1], properties);
  }

  /** Emits `feature_used`. */
  async featureUsed(
    userId: string,
    properties: { feature: string; count?: number },
  ): Promise<void> {
    await this.emit(userId, STANDARD_EVENT_NAMES[2], properties);
  }

  /** Emits `onboarding_step`. */
  async onboardingStep(
    userId: string,
    properties: { step: string; completed?: boolean },
  ): Promise<void> {
    await this.emit(userId, STANDARD_EVENT_NAMES[3], properties);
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
    await this.emit(userId, STANDARD_EVENT_NAMES[4], properties);
  }

  /**
   * Emits `subscription_cancelled` — flips the user to the `cancelled`
   * lifecycle stage (active-but-departing). Distinct from `churned` (truly
   * gone after grace period). Use when the founder has clicked Cancel but
   * still has access.
   */
  async subscriptionCancelled(
    userId: string,
    properties?: { reason?: string; effectiveAt?: string },
  ): Promise<void> {
    await this.emit(userId, STANDARD_EVENT_NAMES[5], properties);
  }

  /** Emits `payment_failed`. */
  async paymentFailed(userId: string, properties?: { reason?: string }): Promise<void> {
    await this.emit(userId, STANDARD_EVENT_NAMES[6], properties);
  }

  /** Emits `trial_expiring`. */
  async trialExpiring(userId: string, properties: { daysLeft: number }): Promise<void> {
    await this.emit(userId, STANDARD_EVENT_NAMES[7], properties);
  }

  /** Emits `user_invited`. */
  async userInvited(userId: string, properties: { invitedEmail: string }): Promise<void> {
    await this.emit(userId, STANDARD_EVENT_NAMES[8], properties);
  }

  /**
   * Emits `usage_threshold_reached` — drives the `plan_limit_upsell` trigger.
   * Send when a user crosses a configurable usage threshold (default 80%)
   * against a metered plan limit. `meter` is an optional free-form label
   * (e.g. `'seats'`, `'api_calls'`) so audience rules can target a specific
   * meter; `limit` is the absolute cap if known.
   */
  async usageThresholdReached(
    userId: string,
    properties: { usagePercent: number; meter?: string; limit?: number },
  ): Promise<void> {
    await this.emit(userId, STANDARD_EVENT_NAMES[9], properties);
  }

  private async emit(userId: string, name: string, properties?: EventProperties): Promise<void> {
    await this.http.request({
      method: 'POST',
      path: '/api/v1/events',
      body: {
        external_user_id: userId,
        name,
        properties: properties ?? {},
      },
    });
  }
}
