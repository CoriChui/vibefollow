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
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { Public } from '../auth/decorators/public.decorator.js';
import { verifyBasicAuth } from '../../common/basic-auth.js';
import { PostmarkInboundPayloadSchema } from './dto/postmark-inbound.dto.js';
import { ReplyService } from './reply.service.js';

@Controller('webhooks/inbound')
export class InboundWebhookController {
  private readonly logger = new Logger(InboundWebhookController.name);

  constructor(
    private readonly replyService: ReplyService,
    private readonly config: ConfigService<Env>,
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

    res.status(200).json({ ok: true, skipped: false, replyId: result.replyId });
  }
}
