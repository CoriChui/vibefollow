/**
 * Billing controller — Stripe Checkout entry, self-serve cancel, and the
 * Stripe webhook receiver.
 *
 * Routes:
 *   POST /billing/checkout    — founder-auth; returns hosted Checkout URL
 *   POST /billing/cancel      — founder-auth; flips cancel_at_period_end
 *   POST /billing/reactivate  — founder-auth; undoes a scheduled cancel
 *   POST /billing/webhook     — public; Stripe-Signature-verified
 *
 * The webhook route requires the RAW request body for signature verification.
 * `main.ts` enables `rawBody: true` so `req.rawBody` is populated.
 *
 * Phase 2.5: subscription is founder-scoped (not project-scoped). One
 * subscription per founder applies to all their projects (pooled limits per
 * PLAN_LIMITS).
 */

import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { Request, Response } from 'express';
import type Stripe from 'stripe';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/zod/zod-validation.pipe.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  BillingService,
  getCurrentPeriodEndDate,
  type BillingInterval,
} from './billing.service.js';

const CheckoutSchema = z.object({
  plan: z.enum(['startup', 'growing', 'scale']),
  interval: z.enum(['monthly', 'annual']),
});
type CheckoutDto = z.infer<typeof CheckoutSchema>;

@Controller('billing')
export class BillingController {
  private readonly logger = new Logger(BillingController.name);

  constructor(
    private readonly billing: BillingService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // ─── Checkout ───────────────────────────────────────────────────────────

  @Post('checkout')
  @HttpCode(HttpStatus.OK)
  async checkout(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Body(new ZodValidationPipe(CheckoutSchema)) dto: CheckoutDto,
  ): Promise<{ data: { url: string } }> {
    const founderRow = await this.prisma.founder.findUnique({
      where: { id: founder.id },
      select: {
        stripeCustomerId: true,
        subscription: { select: { stripeSubscriptionId: true, status: true } },
      },
    });

    const frontendUrl = this.config.get('FRONTEND_URL', { infer: true });

    // If the founder already has a live Stripe subscription, a fresh Checkout
    // would create a SECOND subscription on Stripe's side without cancelling
    // the first — they'd be billed twice on the next cycle. Route plan
    // changes through the Customer Portal instead: it handles tier switches
    // with proper proration (via the portal config defaults) and replaces
    // the existing subscription atomically.
    const existingSub = founderRow?.subscription;
    const isLiveSub =
      existingSub &&
      existingSub.status !== 'canceled' &&
      existingSub.status !== 'incomplete_expired';
    if (isLiveSub && founderRow?.stripeCustomerId) {
      this.logger.log(
        {
          founderId: founder.id,
          currentSub: existingSub.stripeSubscriptionId,
          requestedPlan: dto.plan,
        },
        'checkout: founder has live sub — routing through Customer Portal for plan change',
      );
      const { url } = await this.billing.createPortalSession({
        stripeCustomerId: founderRow.stripeCustomerId,
        returnUrl: `${frontendUrl}/projects/billing`,
      });
      return { data: { url } };
    }

    const { url } = await this.billing.createCheckoutSession({
      founderId: founder.id,
      plan: dto.plan,
      interval: dto.interval,
      founderEmail: founder.email,
      stripeCustomerId: founderRow?.stripeCustomerId ?? null,
      successUrl: `${frontendUrl}/projects/billing?upgraded=1`,
      cancelUrl: `${frontendUrl}/projects/billing?cancelled=1`,
    });

    return { data: { url } };
  }

  // ─── Cancel + reactivate ────────────────────────────────────────────────

  @Post('cancel')
  @HttpCode(HttpStatus.OK)
  async cancel(
    @CurrentFounder() founder: FounderWithoutPassword,
  ): Promise<{ data: { cancelAtPeriodEnd: true; currentPeriodEnd: string | null } }> {
    const sub = await this.findOwnedSubscription(founder.id);
    const updated = await this.billing.cancelSubscription(sub.stripeSubscriptionId);
    // Don't write to our DB here — the customer.subscription.updated webhook
    // syncs cancel_at_period_end. Webhook is authoritative.
    const periodEnd = getCurrentPeriodEndDate(updated);
    return {
      data: {
        cancelAtPeriodEnd: true,
        currentPeriodEnd: periodEnd ? periodEnd.toISOString() : null,
      },
    };
  }

  @Post('reactivate')
  @HttpCode(HttpStatus.OK)
  async reactivate(
    @CurrentFounder() founder: FounderWithoutPassword,
  ): Promise<{ data: { cancelAtPeriodEnd: false } }> {
    const sub = await this.findOwnedSubscription(founder.id);
    await this.billing.reactivateSubscription(sub.stripeSubscriptionId);
    return { data: { cancelAtPeriodEnd: false } };
  }

  // ─── Customer portal ────────────────────────────────────────────────────

  @Post('portal')
  @HttpCode(HttpStatus.OK)
  async portal(
    @CurrentFounder() founder: FounderWithoutPassword,
  ): Promise<{ data: { url: string } }> {
    const row = await this.prisma.founder.findUnique({
      where: { id: founder.id },
      select: { stripeCustomerId: true },
    });
    if (!row?.stripeCustomerId) {
      throw new HttpException(
        {
          errors: [
            {
              code: 'no_stripe_customer',
              message: 'No Stripe customer on file — start a subscription first.',
            },
          ],
        },
        HttpStatus.NOT_FOUND,
      );
    }
    const frontendUrl = this.config.get('FRONTEND_URL', { infer: true });
    const { url } = await this.billing.createPortalSession({
      stripeCustomerId: row.stripeCustomerId,
      returnUrl: `${frontendUrl}/projects/billing`,
    });
    return { data: { url } };
  }

  private async findOwnedSubscription(
    founderId: string,
  ): Promise<{ stripeSubscriptionId: string }> {
    const row = await this.prisma.subscription.findUnique({
      where: { founderId },
      select: { stripeSubscriptionId: true },
    });
    if (!row) {
      throw new HttpException(
        {
          errors: [{ code: 'subscription_not_found', message: 'No active subscription.' }],
        },
        HttpStatus.NOT_FOUND,
      );
    }
    return row;
  }

  // ─── Webhook ────────────────────────────────────────────────────────────

  @Post('webhook')
  @Public()
  @HttpCode(HttpStatus.OK)
  async webhook(@Req() req: Request, @Res() res: Response): Promise<void> {
    const signature = req.headers['stripe-signature'];
    if (typeof signature !== 'string') {
      res.status(400).json({
        errors: [{ code: 'missing_signature', message: 'Stripe-Signature header is required.' }],
      });
      return;
    }
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    if (!rawBody) {
      res.status(500).json({
        errors: [{ code: 'raw_body_missing', message: 'Raw request body not captured.' }],
      });
      return;
    }

    let event: Stripe.Event;
    try {
      event = this.billing.constructWebhookEvent(rawBody, signature);
    } catch (err) {
      if (err instanceof HttpException) {
        res.status(err.getStatus()).json(err.getResponse());
        return;
      }
      throw err;
    }

    // Idempotency check — Stripe retries on non-2xx, so a successful handle
    // must mark the event id as processed BEFORE the handler runs.
    try {
      await this.prisma.stripeWebhookEvent.create({
        data: { id: event.id, type: event.type },
      });
    } catch {
      this.logger.log({ eventId: event.id, type: event.type }, 'webhook duplicate — skipping');
      res.status(200).json({ received: true, duplicate: true });
      return;
    }

    try {
      await this.dispatch(event);
    } catch (err) {
      // Roll back the idempotency marker so Stripe retries succeed once the
      // bug is fixed. Without this, a transient bug becomes a permanent
      // dropped-event.
      await this.prisma.stripeWebhookEvent.delete({ where: { id: event.id } }).catch(() => null);
      throw err;
    }

    res.status(200).json({ received: true });
  }

  private async dispatch(event: Stripe.Event): Promise<void> {
    this.logger.log({ eventId: event.id, type: event.type }, 'webhook event received');

    switch (event.type) {
      case 'checkout.session.completed':
        await this.handleCheckoutSessionCompleted(event.data.object);
        break;
      case 'customer.subscription.updated':
        await this.handleSubscriptionUpdated(event.data.object);
        break;
      case 'customer.subscription.deleted':
        await this.handleSubscriptionDeleted(event.data.object);
        break;
      case 'invoice.payment_failed':
        await this.handleInvoicePaymentFailed(event.data.object);
        break;
      case 'invoice.payment_succeeded':
        await this.handleInvoicePaymentSucceeded(event.data.object);
        break;
      default:
        this.logger.log({ type: event.type }, 'webhook event ignored');
    }
  }

  private async handleCheckoutSessionCompleted(session: Stripe.Checkout.Session): Promise<void> {
    const founderId = session.client_reference_id ?? session.metadata?.founderId ?? null;
    const plan = session.metadata?.plan as 'startup' | 'growing' | 'scale' | undefined;
    if (!founderId || !plan) {
      this.logger.warn(
        { sessionId: session.id, founderId, plan },
        'checkout.session.completed missing founderId or plan in metadata',
      );
      return;
    }
    if (!session.subscription || !session.customer) {
      this.logger.warn(
        { sessionId: session.id },
        'checkout.session.completed without subscription/customer (one-time charge?)',
      );
      return;
    }
    const subscriptionId =
      typeof session.subscription === 'string' ? session.subscription : session.subscription.id;
    const customerId =
      typeof session.customer === 'string' ? session.customer : session.customer.id;

    const subscription = await this.billing.retrieveSubscription(subscriptionId);
    const priceId = subscription.items.data[0]?.price.id ?? '';

    const currentPeriodEnd = getCurrentPeriodEndDate(subscription);
    await this.prisma.$transaction([
      this.prisma.subscription.upsert({
        where: { founderId },
        create: {
          founderId,
          stripeCustomerId: customerId,
          stripeSubscriptionId: subscriptionId,
          stripePriceId: priceId,
          status: subscription.status,
          currentPeriodEnd,
          cancelAtPeriodEnd: subscription.cancel_at_period_end,
        },
        update: {
          stripeCustomerId: customerId,
          stripeSubscriptionId: subscriptionId,
          stripePriceId: priceId,
          status: subscription.status,
          currentPeriodEnd,
          cancelAtPeriodEnd: subscription.cancel_at_period_end,
        },
      }),
      this.prisma.founder.update({
        where: { id: founderId },
        data: {
          plan,
          planExpiresAt: null,
          planAnniversary: new Date(),
          stripeCustomerId: customerId,
        },
      }),
    ]);

    this.logger.log(
      { founderId, subscriptionId, plan },
      'checkout.session.completed processed — founder upgraded',
    );
  }

  private async handleSubscriptionUpdated(subscription: Stripe.Subscription): Promise<void> {
    const founderId =
      (subscription.metadata?.founderId as string | undefined) ??
      (await this.resolveFounderIdFromSubscriptionId(subscription.id));
    if (!founderId) {
      this.logger.warn(
        { subscriptionId: subscription.id },
        'subscription.updated without resolvable founderId',
      );
      return;
    }
    const priceId = subscription.items.data[0]?.price.id ?? '';
    await this.prisma.subscription.update({
      where: { stripeSubscriptionId: subscription.id },
      data: {
        status: subscription.status,
        stripePriceId: priceId,
        currentPeriodEnd: getCurrentPeriodEndDate(subscription),
        cancelAtPeriodEnd: subscription.cancel_at_period_end,
      },
    });
    this.logger.log(
      { subscriptionId: subscription.id, founderId, status: subscription.status },
      'subscription.updated processed',
    );
  }

  private async handleSubscriptionDeleted(subscription: Stripe.Subscription): Promise<void> {
    const founderId = await this.resolveFounderIdFromSubscriptionId(subscription.id);
    if (!founderId) return;

    await this.prisma.$transaction([
      this.prisma.subscription.update({
        where: { stripeSubscriptionId: subscription.id },
        data: { status: 'canceled', cancelAtPeriodEnd: true },
      }),
      // Drop the founder back to trial state — they can re-subscribe anytime
      // via Checkout. We keep the Subscription row for audit + analytics.
      this.prisma.founder.update({
        where: { id: founderId },
        data: { plan: 'trial', planExpiresAt: new Date() },
      }),
    ]);
    this.logger.log(
      { subscriptionId: subscription.id, founderId },
      'subscription.deleted processed — founder downgraded to trial',
    );
  }

  /**
   * Flip the subscription to `past_due` when Stripe reports a failed
   * renewal charge. Stripe will retry per the smart-retry schedule (3 by
   * default, then `customer.subscription.deleted` if all fail). We don't
   * change `founder.plan` here — the founder keeps access through the
   * retry window so we don't immediately revoke service for a transient
   * card issue. The UI shows a banner driven by `subscription.status`.
   */
  private async handleInvoicePaymentFailed(invoice: Stripe.Invoice): Promise<void> {
    const subscriptionId = (invoice as { subscription?: string | { id: string } }).subscription;
    const stripeSubscriptionId =
      typeof subscriptionId === 'string' ? subscriptionId : (subscriptionId?.id ?? null);
    if (!stripeSubscriptionId) {
      this.logger.warn({ invoiceId: invoice.id }, 'invoice.payment_failed without subscription id');
      return;
    }
    const founderId = await this.resolveFounderIdFromSubscriptionId(stripeSubscriptionId);
    if (!founderId) return;

    // Keep the FIRST failure timestamp so the 7-day downgrade clock runs
    // from the original failure, not the latest retry. updateMany with a
    // pastDueSince=null filter is a no-op when already set.
    await this.prisma.subscription.update({
      where: { stripeSubscriptionId },
      data: { status: 'past_due' },
    });
    await this.prisma.subscription.updateMany({
      where: { stripeSubscriptionId, pastDueSince: null },
      data: { pastDueSince: new Date() },
    });
    this.logger.warn(
      { stripeSubscriptionId, founderId, invoiceId: invoice.id },
      'invoice.payment_failed — subscription marked past_due',
    );
  }

  /**
   * Clear `past_due` once Stripe confirms a successful renewal charge —
   * either from a smart-retry or after the founder updated their card via
   * the customer portal. `customer.subscription.updated` would also bring
   * status back in sync, but it sometimes arrives after invoice events,
   * so we belt-and-suspender on the invoice event too.
   */
  private async handleInvoicePaymentSucceeded(invoice: Stripe.Invoice): Promise<void> {
    const subscriptionId = (invoice as { subscription?: string | { id: string } }).subscription;
    const stripeSubscriptionId =
      typeof subscriptionId === 'string' ? subscriptionId : (subscriptionId?.id ?? null);
    if (!stripeSubscriptionId) return;
    const founderId = await this.resolveFounderIdFromSubscriptionId(stripeSubscriptionId);
    if (!founderId) return;

    const row = await this.prisma.subscription.findUnique({
      where: { stripeSubscriptionId },
      select: { status: true },
    });
    if (row?.status === 'past_due') {
      await this.prisma.subscription.update({
        where: { stripeSubscriptionId },
        data: { status: 'active', pastDueSince: null },
      });
      this.logger.log(
        { stripeSubscriptionId, founderId },
        'invoice.payment_succeeded — past_due → active',
      );
    }
  }

  private async resolveFounderIdFromSubscriptionId(
    stripeSubscriptionId: string,
  ): Promise<string | null> {
    const row = await this.prisma.subscription.findUnique({
      where: { stripeSubscriptionId },
      select: { founderId: true },
    });
    return row?.founderId ?? null;
  }
}

// Re-export for tests
export { BillingInterval };
