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
import { BillingService, type BillingInterval } from './billing.service.js';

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
      select: { stripeCustomerId: true },
    });

    const frontendUrl = this.config.get('FRONTEND_URL', { infer: true });
    const { url } = await this.billing.createCheckoutSession({
      founderId: founder.id,
      plan: dto.plan,
      interval: dto.interval,
      founderEmail: founder.email,
      stripeCustomerId: founderRow?.stripeCustomerId ?? null,
      successUrl: `${frontendUrl}/projects/billing?upgraded=1`,
      cancelUrl: `${frontendUrl}/pricing?cancelled=1`,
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
    return {
      data: {
        cancelAtPeriodEnd: true,
        currentPeriodEnd: updated.current_period_end
          ? new Date(updated.current_period_end * 1000).toISOString()
          : null,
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
        // V2: log only. V3 will email + flip to past_due UX.
        this.logger.warn({ eventId: event.id }, 'invoice.payment_failed (V2: log only)');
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

    await this.prisma.$transaction([
      this.prisma.subscription.upsert({
        where: { founderId },
        create: {
          founderId,
          stripeCustomerId: customerId,
          stripeSubscriptionId: subscriptionId,
          stripePriceId: priceId,
          status: subscription.status,
          currentPeriodEnd: subscription.current_period_end
            ? new Date(subscription.current_period_end * 1000)
            : null,
          cancelAtPeriodEnd: subscription.cancel_at_period_end,
        },
        update: {
          stripeCustomerId: customerId,
          stripeSubscriptionId: subscriptionId,
          stripePriceId: priceId,
          status: subscription.status,
          currentPeriodEnd: subscription.current_period_end
            ? new Date(subscription.current_period_end * 1000)
            : null,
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
        currentPeriodEnd: subscription.current_period_end
          ? new Date(subscription.current_period_end * 1000)
          : null,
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
