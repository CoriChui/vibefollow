/**
 * DemoController — public demo API.
 *
 * POST /api/demo/start      — create lead + analyze product URL
 * POST /api/demo/describe   — analyze from description (skips homepage fetch)
 * POST /api/demo/generate   — SSE: generate email + stream insights
 *
 * All endpoints are @Public() (no JWT required).
 * Rate limiting is applied via DemoRateLimitGuard.
 */

import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  Post,
  Res,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import type { Env } from '@ai-revenue-manager/shared';

import { Public } from '../auth/decorators/public.decorator.js';
import { MetaConversionsService } from '../meta/meta-conversions.service.js';
import { TelegramNotifierService } from '../telegram/telegram-notifier.service.js';
import { DemoRateLimitGuard } from './demo-rate-limit.guard.js';
import { DemoLeadService } from './demo-lead.service.js';
import { DemoBudgetService } from './demo-budget.service.js';
import { DemoExtractionService } from './demo-extraction.service.js';
import { DemoGenerationService } from './demo-generation.service.js';
import { DemoMetricsService } from './demo-metrics.service.js';
import { DemoTimingService } from './demo-timing.service.js';
import { signDemoSession, verifyDemoSession } from './demo-session.js';
import { DemoStartDto } from './dto/demo-start.dto.js';
import { DemoDescribeDto } from './dto/demo-describe.dto.js';
import { DemoGenerateDto } from './dto/demo-generate.dto.js';

/** Demo session max age: 2 hours. */
const SESSION_MAX_AGE_MS = 2 * 60 * 60 * 1000;

@Public()
@UseGuards(DemoRateLimitGuard)
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true }))
@Controller('demo')
export class DemoController {
  private readonly logger = new Logger(DemoController.name);

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly leadService: DemoLeadService,
    private readonly budget: DemoBudgetService,
    private readonly extraction: DemoExtractionService,
    private readonly generation: DemoGenerationService,
    private readonly metrics: DemoMetricsService,
    private readonly timing: DemoTimingService,
    private readonly metaConversions: MetaConversionsService,
    private readonly telegram: TelegramNotifierService,
  ) {}

  // ── POST /demo/start ─────────────────────────────────────────────────────

  @Post('start')
  @HttpCode(HttpStatus.OK)
  async start(@Body() dto: DemoStartDto): Promise<Record<string, unknown>> {
    const secret = this.getSecret();

    // Persist the lead first — even if extraction fails, we have the domain.
    const domain = this.extractDomain(dto.productUrl);
    const lead = await this.leadService.createLead({
      email: dto.email,
      name: dto.name,
      domain,
      utm: dto.utm ?? null,
    });

    const demoSessionId = signDemoSession(lead.id, secret);

    // Budget check after lead creation so the lead is always persisted,
    // even when the daily cap is already exhausted.
    await this.budget.assertWithinDailyCap();

    let result;
    try {
      result = await this.extraction.analyze(dto.productUrl);
    } catch (err: unknown) {
      this.logger.warn(
        { productUrl: dto.productUrl, error: String(err) },
        'demo extraction failed',
      );
      throw new HttpException(
        {
          errors: [
            {
              code: 'demo_analyze_failed',
              message:
                'Could not analyze the product URL. Please try describing your product instead.',
            },
          ],
        },
        HttpStatus.BAD_GATEWAY,
      );
    }

    // Notify on successful product extraction (needsDescription:false means we
    // have productContext + events). Skip when extraction fell back to the
    // description prompt — no product context is available yet.
    if (!result.needsDescription && result.productContext) {
      void this.telegram
        .notifyLead({
          email: dto.email,
          domain: result.productContext.domain,
          productName: result.productContext.productName,
          events: result.events,
        })
        .catch(() => undefined);
    }

    return { data: { demoSessionId, ...result } };
  }

  // ── POST /demo/describe ──────────────────────────────────────────────────

  @Post('describe')
  @HttpCode(HttpStatus.OK)
  async describe(@Body() dto: DemoDescribeDto): Promise<Record<string, unknown>> {
    const secret = this.getSecret();

    const session = verifyDemoSession(dto.demoSessionId, secret, SESSION_MAX_AGE_MS);
    if (session === null) {
      throw new HttpException(
        {
          errors: [
            { code: 'demo_session_invalid', message: 'Demo session is invalid or expired.' },
          ],
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    await this.budget.assertWithinDailyCap();
    const result = await this.extraction.analyzeFromDescription(dto.productUrl, dto.description);
    return { data: result };
  }

  // ── POST /demo/generate (SSE) ────────────────────────────────────────────

  @Post('generate')
  async generate(
    @Body() dto: DemoGenerateDto,
    @Res({ passthrough: false }) res: Response,
  ): Promise<void> {
    const secret = this.getSecret();

    // Session verification must happen BEFORE writing SSE headers so we can
    // still respond with a normal JSON 401 on invalid sessions.
    const session = verifyDemoSession(dto.demoSessionId, secret, SESSION_MAX_AGE_MS);
    if (session === null) {
      throw new HttpException(
        {
          errors: [
            { code: 'demo_session_invalid', message: 'Demo session is invalid or expired.' },
          ],
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    // Budget check also before headers — cap exceeded returns a normal 429.
    await this.budget.assertWithinDailyCap();

    // Resolve the lead for CAPI + senderName personalization.
    // Fire-and-forget: CAPI failure must never block or affect the SSE response.
    const leadPromise = this.leadService.findById(session.leadId);

    void leadPromise.then((lead) => {
      // Only fire CAPI when email is present — we need a strong match identifier.
      // Without an email the event would be untethered and skew Meta attribution.
      if (lead?.email) {
        void this.metaConversions
          .sendCustomEvent(
            'GenerateDemoEmail',
            {
              email: lead.email,
              userId: lead.id,
              firstName: lead.name ?? undefined,
              eventSourceUrl:
                (this.config.get('DEMO_PUBLIC_URL_BASE', { infer: true }) ?? '') + '/demo',
            },
            { domain: dto.productContext.domain, trigger_rule: dto.event.triggerRule },
          )
          .catch((e: unknown) => {
            this.logger.warn(`demo meta capi failed: ${String(e)}`);
          });
      }
    });

    // From here on, errors must be sent as SSE events.
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const send = (event: string, data: Record<string, unknown>): void => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const lead = await leadPromise;
      const email = await this.generation.generate({
        productContext: dto.productContext,
        event: dto.event,
        senderName: lead?.name ?? undefined,
      });

      send('email', {
        subject: email.subject,
        bodyHtml: email.bodyHtml,
        bodyText: email.bodyText,
        ctaLabel: email.ctaLabel,
        ctaUrl: email.ctaUrl,
        reasoning: email.reasoning,
      });

      const estimate = this.metrics.estimate({
        triggerRule: dto.event.triggerRule,
        subject: email.subject,
        bodyText: email.bodyText,
      });

      const sendDay = this.timing.sendDayFor(dto.event.triggerRule);

      send('insights', { sendDay, estimate });

      // Telegram notification — fire and forget alongside Meta; must never block the SSE stream.
      void this.telegram
        .notifyGenerated({
          email: lead?.email,
          domain: dto.productContext.domain,
          eventLabel: dto.event.label,
          subject: email.subject,
          openRatePct: estimate.openRatePct,
          ctaRatePct: estimate.ctaRatePct,
          sendDayCopy: sendDay.copy,
        })
        .catch(() => undefined);

      // Persist the run — fire and forget (void is intentional; a recordRun
      // failure must not break the SSE stream or lose the email already sent).
      this.leadService
        .recordRun({
          leadId: session.leadId,
          triggerRule: dto.event.triggerRule,
          subject: email.subject,
          bodyText: email.bodyText,
          openRatePct: estimate.openRatePct,
          ctaRatePct: estimate.ctaRatePct,
          reasoning: email.reasoning,
        })
        .catch((err: unknown) => {
          this.logger.error(
            { leadId: session.leadId, error: String(err) },
            'demo recordRun failed',
          );
        });

      send('done', {});
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Generation failed.';
      send('error', { message });
    } finally {
      res.end();
    }
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private getSecret(): string {
    const secret = this.config.get('DEMO_SESSION_HMAC_SECRET', { infer: true });
    if (!secret) {
      throw new HttpException(
        {
          errors: [
            {
              code: 'demo_unavailable',
              message: 'Demo is not currently available.',
            },
          ],
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return secret;
  }

  private extractDomain(productUrl: string): string {
    try {
      return new URL(productUrl).hostname.toLowerCase();
    } catch {
      return productUrl.trim().toLowerCase();
    }
  }
}
