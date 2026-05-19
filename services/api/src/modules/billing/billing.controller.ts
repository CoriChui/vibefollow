/**
 * Billing controller — Stripe Checkout entry, self-serve cancel, and the
 * Stripe webhook receiver.
 *
 * Routes:
 *   POST /billing/checkout            — founder-auth; returns hosted Checkout URL
 *   POST /billing/cancel/:projectId   — founder-auth; flips cancel_at_period_end
 *   POST /billing/reactivate/:projectId — founder-auth; undoes a scheduled cancel
 *   POST /billing/webhook             — public; Stripe-Signature-verified
 *
 * The webhook route requires the RAW request body for signature verification.
 * `main.ts` registers a `bodyParser.raw({ type: 'application/json' })` route
 * for /api/billing/webhook BEFORE the global JSON body parser so this works.
 */

import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { Request, Response } from 'express';
import type Stripe from 'stripe';
import { ConfigService } from '@nestjs/config';
import type { Env, Plan } from '@ai-revenue-manager/shared';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/zod/zod-validation.pipe.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { PrismaService } from '../../database/prisma.service.js';
import { BillingService, type BillingInterval } from './billing.service.js';

const CheckoutSchema = z.object({
  projectId: z.string().uuid(),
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
    // Confirm the founder owns the project — Checkout would silently succeed
    // otherwise (since Stripe doesn't know about our project model) and the
    // webhook would later resolve to the wrong project.
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, founderId: founder.id },
      select: { id: true },
    });
    if (!project) {
      throw new HttpException(
        { errors: [{ code: 'project_not_found', message: 'Project not found.' }] },
        HttpStatus.NOT_FOUND,
      );
    }

    const frontendUrl = this.config.get('FRONTEND_URL', { infer: true });
    const { url } = await this.billing.createCheckoutSession({
      projectId: dto.projectId,
      plan: dto.plan,
      interval: dto.interval,
      founderEmail: founder.email,
      successUrl: `${frontendUrl}/projects/billing?upgraded=1`,
      cancelUrl: `${frontendUrl}/pricing?cancelled=1`,
    });

    return { data: { url } };
  }

  // ─── Cancel + reactivate ────────────────────────────────────────────────

  @Post('cancel/:projectId')
  @HttpCode(HttpStatus.OK)
  async cancel(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ): Promise<{ data: { cancelAtPeriodEnd: true; currentPeriodEnd: string | null } }> {
    const sub = await this.findOwnedSubscription(founder.id, projectId);
    const updated = await this.billing.cancelSubscription(sub.stripeSubscriptionId);
    // Don't write to our DB here — the customer.subscription.updated webhook
    // will sync the cancel_at_period_end flag. Webhook is authoritative.
    return {
      data: {
        cancelAtPeriodEnd: true,
        currentPeriodEnd: updated.current_period_end
          ? new Date(updated.current_period_end * 1000).toISOString()
          : null,
      },
    };
  }

  @Post('reactivate/:projectId')
  @HttpCode(HttpStatus.OK)
  async reactivate(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ): Promise<{ data: { cancelAtPeriodEnd: false } }> {
    const sub = await this.findOwnedSubscription(founder.id, projectId);
    await this.billing.reactivateSubscription(sub.stripeSubscriptionId);
    return { data: { cancelAtPeriodEnd: false } };
  }

  private async findOwnedSubscription(
    founderId: string,
    projectId: string,
  ): Promise<{ stripeSubscriptionId: string }> {
    const row = await this.prisma.subscription.findFirst({
      where: {
        projectId,
        project: { founderId },
      },
      select: { stripeSubscriptionId: true },
    });
    if (!row) {
      throw new HttpException(
        {
          errors: [
            { code: 'subscription_not_found', message: 'No active subscription for this project.' },
          ],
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
    // `req.rawBody` is set by `NestFactory.create({rawBody: true})` in main.ts.
    // Stripe's `constructEvent` requires the unmodified payload bytes — the
    // JSON-parsed `req.body` would re-serialize with different whitespace and
    // fail signature verification.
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
    // must mark the event id as processed BEFORE the handler runs. Race
    // condition: if two retries fire concurrently, both pass the read but
    // only one wins the unique-index insert. The loser logs a benign skip.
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
    const projectId = session.client_reference_id ?? session.metadata?.projectId ?? null;
    const plan = session.metadata?.plan as Plan | undefined;
    if (!projectId || !plan) {
      this.logger.warn(
        { sessionId: session.id, projectId, plan },
        'checkout.session.completed missing projectId or plan in metadata',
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
    // Fetch the subscription to get the current price + period end.
    const subscriptionId =
      typeof session.subscription === 'string' ? session.subscription : session.subscription.id;
    const customerId =
      typeof session.customer === 'string' ? session.customer : session.customer.id;

    // Pull the live Stripe Subscription so we know status + period end + price.
    // (Webhook payloads don't include the latter consistently.)
    const stripe = (this.billing as unknown as { stripe: Stripe | null }).stripe;
    if (!stripe) throw new Error('stripe client not initialised');
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    const priceId = subscription.items.data[0]?.price.id ?? '';

    await this.prisma.$transaction([
      this.prisma.subscription.upsert({
        where: { projectId },
        create: {
          projectId,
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
      this.prisma.project.update({
        where: { id: projectId },
        data: {
          plan: plan as 'startup' | 'growing' | 'scale',
          planExpiresAt: null,
          planAnniversary: new Date(),
        },
      }),
    ]);

    this.logger.log(
      { projectId, subscriptionId, plan },
      'checkout.session.completed processed — project upgraded',
    );
  }

  private async handleSubscriptionUpdated(subscription: Stripe.Subscription): Promise<void> {
    const projectId =
      (subscription.metadata?.projectId as string | undefined) ??
      (await this.resolveProjectIdFromSubscriptionId(subscription.id));
    if (!projectId) {
      this.logger.warn(
        { subscriptionId: subscription.id },
        'subscription.updated without resolvable projectId',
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
      { subscriptionId: subscription.id, projectId, status: subscription.status },
      'subscription.updated processed',
    );
  }

  private async handleSubscriptionDeleted(subscription: Stripe.Subscription): Promise<void> {
    const projectId = await this.resolveProjectIdFromSubscriptionId(subscription.id);
    if (!projectId) return;

    await this.prisma.$transaction([
      this.prisma.subscription.update({
        where: { stripeSubscriptionId: subscription.id },
        data: { status: 'canceled', cancelAtPeriodEnd: true },
      }),
      // Drop the project back to trial state — the founder can re-subscribe
      // anytime via Checkout, and meanwhile autopilot stops sending. We do
      // NOT delete the Subscription row; it remains for audit + analytics.
      this.prisma.project.update({
        where: { id: projectId },
        data: { plan: 'trial', planExpiresAt: new Date() },
      }),
    ]);
    this.logger.log(
      { subscriptionId: subscription.id, projectId },
      'subscription.deleted processed — project downgraded to trial',
    );
  }

  private async resolveProjectIdFromSubscriptionId(
    stripeSubscriptionId: string,
  ): Promise<string | null> {
    const row = await this.prisma.subscription.findUnique({
      where: { stripeSubscriptionId },
      select: { projectId: true },
    });
    return row?.projectId ?? null;
  }
}

// Re-export for tests
export { BillingInterval };
