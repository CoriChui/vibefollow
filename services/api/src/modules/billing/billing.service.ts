/**
 * BillingService — thin wrapper around the Stripe Node SDK.
 *
 * Responsibilities:
 *   - resolvePriceId(plan, interval) — env-var lookup (single source of truth)
 *   - createCheckoutSession({projectId, plan, interval, founder}) — returns hosted Checkout URL
 *   - cancelSubscription(subscriptionId) — flips `cancel_at_period_end` true
 *   - verifyWebhookSignature(rawBody, signature) — defers to Stripe SDK
 *
 * The service is idempotent on Stripe side via deterministic
 * `client_reference_id = projectId` on Checkout sessions, so a founder who
 * double-clicks the upgrade button doesn't open two sessions for the same project.
 */

import { Injectable, Logger, BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import type { Env, Plan } from '@ai-revenue-manager/shared';
import { PLAN_PRICES_MONTHLY_USD } from '@ai-revenue-manager/shared';

export type BillingInterval = 'monthly' | 'annual';

/**
 * Stripe API versions from 2024-09-30+ moved `current_period_end` and
 * `current_period_start` off the Subscription top-level onto each
 * SubscriptionItem (multi-period support). Read the item value first,
 * fall back to top-level for older API versions. Subscriptions with a
 * single line item — the only shape we create — have one items[0] entry.
 *
 * https://docs.stripe.com/changelog/basil/2025-03-31/billing-period-changes
 */
export function getCurrentPeriodEndUnix(sub: Stripe.Subscription): number | null {
  const item = sub.items.data[0] as { current_period_end?: number | null } | undefined;
  return item?.current_period_end ?? sub.current_period_end ?? null;
}

export function getCurrentPeriodEndDate(sub: Stripe.Subscription): Date | null {
  const unix = getCurrentPeriodEndUnix(sub);
  return unix ? new Date(unix * 1000) : null;
}

export interface CreateCheckoutInput {
  founderId: string;
  plan: Exclude<Plan, 'trial' | 'enterprise'>;
  interval: BillingInterval;
  /** Founder email used to pre-fill Stripe Checkout. */
  founderEmail: string;
  /**
   * Stripe customer id if the founder has previously checked out; null on
   * first checkout. Reusing the customer keeps cards on file + invoice
   * history under one entity instead of one-per-Checkout.
   */
  stripeCustomerId: string | null;
  /** Where to land the founder after success / cancel. */
  successUrl: string;
  cancelUrl: string;
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);
  private readonly stripe: Stripe | null;

  constructor(private readonly config: ConfigService<Env, true>) {
    const key = this.config.get('STRIPE_SECRET_KEY', { infer: true });
    this.stripe = key ? new Stripe(key) : null;
    if (!this.stripe) {
      this.logger.warn('STRIPE_SECRET_KEY not set — billing endpoints will 503 until configured.');
    }
  }

  /**
   * Throws if Stripe isn't configured. Use at the top of any method that
   * needs the live SDK so callers don't have to null-check the client.
   */
  private requireStripe(): Stripe {
    if (!this.stripe) {
      throw new HttpException(
        {
          errors: [
            { code: 'billing_not_configured', message: 'Stripe is not configured on this server.' },
          ],
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return this.stripe;
  }

  /**
   * Maps a (plan, interval) pair to its Stripe price id via env vars.
   * Returns null if the corresponding env var isn't set so the caller can
   * surface a clean 400 rather than a Stripe `No such price` 500.
   */
  resolvePriceId(plan: CreateCheckoutInput['plan'], interval: BillingInterval): string | null {
    const upper = plan.toUpperCase();
    const suffix = interval === 'monthly' ? 'MONTHLY' : 'ANNUAL';
    const envKey = `STRIPE_PRICE_${upper}_${suffix}` as
      | 'STRIPE_PRICE_STARTUP_MONTHLY'
      | 'STRIPE_PRICE_STARTUP_ANNUAL'
      | 'STRIPE_PRICE_GROWING_MONTHLY'
      | 'STRIPE_PRICE_GROWING_ANNUAL'
      | 'STRIPE_PRICE_SCALE_MONTHLY'
      | 'STRIPE_PRICE_SCALE_ANNUAL';
    return this.config.get(envKey, { infer: true }) ?? null;
  }

  /**
   * Creates a hosted Stripe Checkout session for a single subscription line.
   * Session carries `client_reference_id = founderId` so the webhook handler
   * can resolve the Founder. If the founder has previously checked out, we
   * reuse their Stripe customer so cards on file persist; otherwise we let
   * Stripe create a new customer from `customer_email`.
   */
  async createCheckoutSession(input: CreateCheckoutInput): Promise<{ url: string; id: string }> {
    const stripe = this.requireStripe();
    const priceId = this.resolvePriceId(input.plan, input.interval);
    if (!priceId) {
      throw new BadRequestException({
        errors: [
          {
            code: 'price_not_configured',
            message: `No Stripe price configured for ${input.plan} / ${input.interval}.`,
          },
        ],
      });
    }
    if (PLAN_PRICES_MONTHLY_USD[input.plan] === null) {
      throw new BadRequestException({
        errors: [
          {
            code: 'plan_requires_contact',
            message: `${input.plan} is custom-priced — contact us instead.`,
          },
        ],
      });
    }

    // Either reuse the existing Stripe customer OR seed via email. Stripe
    // forbids both customer + customer_email on the same Checkout create.
    const customerArgs = input.stripeCustomerId
      ? { customer: input.stripeCustomerId }
      : { customer_email: input.founderEmail };

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      ...customerArgs,
      client_reference_id: input.founderId,
      // Founder + plan + interval on the session AND on the subscription so
      // both checkout.session.completed and subsequent customer.subscription.*
      // events carry enough context to update the Subscription + Founder rows
      // without a second DB lookup.
      metadata: {
        founderId: input.founderId,
        plan: input.plan,
        interval: input.interval,
      },
      subscription_data: {
        metadata: {
          founderId: input.founderId,
          plan: input.plan,
          interval: input.interval,
        },
      },
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      allow_promotion_codes: true,
    });

    if (!session.url) {
      throw new HttpException(
        { errors: [{ code: 'checkout_no_url', message: 'Stripe returned no checkout URL.' }] },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    this.logger.log(
      {
        founderId: input.founderId,
        plan: input.plan,
        interval: input.interval,
        sessionId: session.id,
      },
      'Stripe checkout session created',
    );

    return { url: session.url, id: session.id };
  }

  /**
   * Schedules the subscription to cancel at the end of the current period.
   * Idempotent — calling again with cancel_at_period_end already true is a no-op.
   */
  async cancelSubscription(subscriptionId: string): Promise<Stripe.Subscription> {
    const stripe = this.requireStripe();
    const updated = await stripe.subscriptions.update(subscriptionId, {
      cancel_at_period_end: true,
    });
    this.logger.log(
      { subscriptionId, currentPeriodEnd: getCurrentPeriodEndUnix(updated) },
      'Stripe subscription set to cancel at period end',
    );
    return updated;
  }

  /**
   * Reactivate a subscription that was scheduled to cancel — flips
   * `cancel_at_period_end` back to false. Called from the UI's "undo cancel"
   * button on the billing settings page.
   */
  async reactivateSubscription(subscriptionId: string): Promise<Stripe.Subscription> {
    const stripe = this.requireStripe();
    return stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: false });
  }

  /**
   * Fetch the current Stripe Subscription. Used by the webhook handler to
   * read status + current_period_end + price right after Checkout completes,
   * since the Checkout event payload doesn't carry those fields consistently.
   */
  async retrieveSubscription(subscriptionId: string): Promise<Stripe.Subscription> {
    const stripe = this.requireStripe();
    return stripe.subscriptions.retrieve(subscriptionId);
  }

  /**
   * Creates a Stripe-hosted Customer Portal session. The portal handles
   * invoices, payment method updates, plan switching (with proration via
   * the portal configuration's defaults — `create_prorations`), and
   * cancel/reactivate — all on Stripe's UI. We keep our own cancel +
   * reactivate API endpoints as a fallback, but founders should manage
   * billing through the portal so card-change + invoice-download work
   * without us building those screens.
   */
  async createPortalSession(input: {
    stripeCustomerId: string;
    returnUrl: string;
  }): Promise<{ url: string }> {
    const stripe = this.requireStripe();
    const session = await stripe.billingPortal.sessions.create({
      customer: input.stripeCustomerId,
      return_url: input.returnUrl,
    });
    if (!session.url) {
      throw new HttpException(
        { errors: [{ code: 'portal_no_url', message: 'Stripe returned no portal URL.' }] },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    this.logger.log(
      { customerId: input.stripeCustomerId, sessionId: session.id },
      'Stripe Customer Portal session created',
    );
    return { url: session.url };
  }

  /**
   * Verifies the Stripe-Signature header against the raw request body using
   * the shared webhook signing secret. Returns the parsed event or throws
   * `signature_verification_failed`.
   */
  constructWebhookEvent(rawBody: Buffer | string, signature: string): Stripe.Event {
    const stripe = this.requireStripe();
    const secret = this.config.get('STRIPE_WEBHOOK_SECRET', { infer: true });
    if (!secret) {
      throw new HttpException(
        {
          errors: [
            {
              code: 'webhook_not_configured',
              message: 'STRIPE_WEBHOOK_SECRET is not set on this server.',
            },
          ],
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    try {
      return stripe.webhooks.constructEvent(rawBody, signature, secret);
    } catch (err) {
      throw new HttpException(
        {
          errors: [
            {
              code: 'signature_verification_failed',
              message: err instanceof Error ? err.message : 'invalid signature',
            },
          ],
        },
        HttpStatus.BAD_REQUEST,
      );
    }
  }
}
