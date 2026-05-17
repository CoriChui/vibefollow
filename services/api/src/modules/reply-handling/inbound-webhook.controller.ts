/**
 * InboundWebhookController — receives inbound reply emails from Postmark.
 *
 * Postmark Inbound webhook authentication:
 *   Postmark does not use HMAC signatures for inbound webhooks. Instead, the
 *   recommended approach is to configure HTTP Basic-auth credentials in the
 *   Postmark inbound webhook settings and verify them on every request.
 *   This controller does exactly that — POSTMARK_INBOUND_USER / POSTMARK_INBOUND_PASS
 *   are compared via constant-time `verifyBasicAuth` to prevent timing attacks.
 *
 * Route: POST /api/webhooks/inbound
 *
 * This route is decorated @Public() to bypass JWT auth (it is a machine-to-machine
 * webhook, not an end-user API call). Security is enforced by Basic-auth.
 */

import { Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { DateTime } from 'luxon';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { Public } from '../auth/decorators/public.decorator.js';
import { verifyBasicAuth } from '../../common/basic-auth.js';
import { PostmarkInboundPayloadSchema } from './dto/postmark-inbound.dto.js';
import { ReplyService } from './reply.service.js';
import { ReplyCopilotAnalyserService } from './reply-copilot-analyser.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { WebhookEmitter } from '../webhooks/webhook-emitter.service.js';

/**
 * Mirror of the SDK's `EmailRepliedEvent.data.tone` union. Inlined (rather
 * than imported from `@vibefollow/sdk`) to keep the API package free of an
 * SDK dependency at runtime. If the SDK union changes, this constant block
 * is the single point of update on the backend.
 */
type RepliedTone = 'positive' | 'neutral' | 'negative' | 'unsubscribe_request';

@Controller('webhooks/inbound')
export class InboundWebhookController {
  private readonly logger = new Logger(InboundWebhookController.name);

  constructor(
    private readonly replyService: ReplyService,
    private readonly config: ConfigService<Env>,
    private readonly replyCopilotAnalyser: ReplyCopilotAnalyserService,
    private readonly prisma: PrismaService,
    private readonly webhookEmitter: WebhookEmitter,
  ) {}

  @Post()
  @Public()
  @HttpCode(200)
  async handleInboundWebhook(@Req() req: Request, @Res() res: Response): Promise<void> {
    // ── 1. Auth ────────────────────────────────────────────────────────────

    const inboundUser = this.config.get<string>('POSTMARK_INBOUND_USER');
    const inboundPass = this.config.get<string>('POSTMARK_INBOUND_PASS');

    if (inboundUser && inboundPass) {
      const valid = verifyBasicAuth(req.headers['authorization'], inboundUser, inboundPass);
      if (!valid) {
        res.status(401).json({ ok: false, reason: 'unauthorized' });
        return;
      }
    }

    // ── 2. Parse body ──────────────────────────────────────────────────────

    const rawBody: unknown = req.body;
    const parsed = PostmarkInboundPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      this.logger.warn(`Inbound webhook: invalid payload shape — ${parsed.error.message}`);
      res.status(200).json({ ok: false, reason: 'invalid_payload_shape' });
      return;
    }

    const payload = parsed.data;

    // ── 3. Persist reply ───────────────────────────────────────────────────

    const result = await this.replyService.persistReply(payload);

    if (result.skipped) {
      this.logger.warn(
        `Inbound webhook: skipped MessageID=${payload.MessageID} reason=${result.reason}`,
      );
      res.status(200).json({ ok: true, skipped: true, reason: result.reason });
      return;
    }

    this.logger.log(
      `Inbound webhook: persisted Reply id=${result.replyId} draftId=${result.draftId ?? 'n/a'} MessageID=${payload.MessageID}`,
    );

    // ── 4. Tone-classify (synchronous) ────────────────────────────────────
    //
    // ReplyCopilotAnalyserService.analyse() never throws upward — failures
    // flip Reply.state to 'failed' internally. We await it here (instead of
    // the historical fire-and-forget) so the outbound email.replied event
    // below carries a real tone instead of a placeholder. The Anthropic call
    // adds ~1-3s of latency to the webhook ack — acceptable because
    // Postmark's inbound retry budget is generous (24h with exponential back-off).
    await this.replyCopilotAnalyser.analyse(result.replyId);

    // ── 5. Fan out email.replied to customer webhook endpoints (Phase Dev2).
    //
    // Look up the persisted Reply (with the just-written tone + intent) plus
    // the originating EmailSendLog (for messageId) and TrackedUser (for
    // externalUserId). Skipping the emit when any piece is missing is safe —
    // the reply itself is recorded and tone-analysed. Emission failure NEVER
    // 500s the webhook (Postmark would back off our endpoint).
    try {
      const reply = await this.prisma.reply.findUnique({
        where: { id: result.replyId },
        select: {
          projectId: true,
          draftId: true,
          bodyText: true,
          tone: true,
          intent: true,
          receivedAt: true,
          trackedUser: { select: { externalUserId: true } },
          draft: {
            select: {
              emailSendLog: { select: { providerMessageId: true } },
            },
          },
        },
      });

      if (reply && reply.draftId && reply.trackedUser) {
        // Map analyser's tone (positive | neutral | negative) into the SDK's
        // wider union. An unsubscribe_intent overrides whatever tone was
        // classified — the SDK exposes 'unsubscribe_request' specifically so
        // customers can short-circuit their own retention pipelines on this
        // signal without re-parsing.
        let tone: RepliedTone = 'neutral';
        if (reply.intent === 'unsubscribe_intent') {
          tone = 'unsubscribe_request';
        } else if (reply.tone === 'positive' || reply.tone === 'negative') {
          tone = reply.tone;
        }

        const messageId = reply.draft?.emailSendLog?.providerMessageId ?? '';
        const receivedAtIso =
          DateTime.fromJSDate(reply.receivedAt, { zone: 'utc' }).toISO() ?? DateTime.utc().toISO();

        await this.webhookEmitter.emit({
          projectId: reply.projectId,
          eventType: 'email.replied',
          data: {
            draftId: reply.draftId,
            projectId: reply.projectId,
            externalUserId: reply.trackedUser.externalUserId,
            messageId,
            replyBody: reply.bodyText,
            tone,
            receivedAt: receivedAtIso,
          },
        });
      } else {
        this.logger.debug(
          { replyId: result.replyId },
          'webhookEmitter.emit email.replied skipped — missing draftId/trackedUser',
        );
      }
    } catch (err) {
      this.logger.error(
        {
          err: String(err),
          eventType: 'email.replied',
          replyId: result.replyId,
        },
        'webhookEmitter.emit failed',
      );
    }

    res.status(200).json({ ok: true, skipped: false, replyId: result.replyId });
  }
}
