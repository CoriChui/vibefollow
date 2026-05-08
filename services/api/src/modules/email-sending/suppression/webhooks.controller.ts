import { Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ConfigService } from '@nestjs/config';
import { EmailSendLogStatus, SuppressionStatus } from '@prisma/client';
import { Public } from '../../auth/decorators/public.decorator.js';
import { DeliverabilityThresholdService } from './deliverability-threshold.service.js';
import { SuppressionService } from './suppression.service.js';
import { EmailSendLogRepository } from '../hallucination-log/email-send-log.repository.js';
import type { Env } from '@ai-revenue-manager/shared';
import { verifyBasicAuth } from '../../../common/basic-auth.js';

// ---------------------------------------------------------------------------
// Postmark webhook payload schema (partial — only fields we care about)
// ---------------------------------------------------------------------------

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const postmarkPayloadSchema = z.object({
  RecordType: z.string(),
  Email: z.string().email().optional(),
  MessageID: z.string().optional(),
  Description: z.string().optional(),
  Metadata: z
    .object({
      projectId: z.string().optional(),
    })
    .optional(),
});

type PostmarkPayload = z.infer<typeof postmarkPayloadSchema>;

// RecordTypes that require a Suppression write
const HARD_BOUNCE_TYPES = new Set<string>(['HardBounce', 'Bounce']);
const SPAM_COMPLAINT_TYPES = new Set<string>(['SpamComplaint']);

// Engagement-event RecordTypes that update the originating EmailSendLog.status
// so the benchmarks endpoint can compute open / click / delivery rates.
// Without this mapping, every send-log row stays at status='sent' forever,
// even when Postmark fires real Open/Click webhooks — the
// `<BenchmarksStrip />` would show 0 opens / 0 clicks for any traffic.
const ENGAGEMENT_TYPE_TO_STATUS: Record<string, EmailSendLogStatus> = {
  Delivery: 'delivered',
  Open: 'opened',
  Click: 'clicked',
};

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

@Controller('webhooks/deliverability')
export class WebhooksController {
  private readonly logger = new Logger(WebhooksController.name);

  constructor(
    private readonly suppressionService: SuppressionService,
    private readonly deliverability: DeliverabilityThresholdService,
    private readonly config: ConfigService<Env>,
    private readonly sendLogRepo: EmailSendLogRepository,
  ) {}

  @Post()
  @Public()
  @HttpCode(200)
  async handleDeliverabilityWebhook(@Req() req: Request, @Res() res: Response): Promise<void> {
    // ── 1. Auth ────────────────────────────────────────────────────────────

    const webhookUser = this.config.get<string>('POSTMARK_WEBHOOK_USER');
    const webhookPass = this.config.get<string>('POSTMARK_WEBHOOK_PASS');

    // If credentials are configured, enforce them
    if (webhookUser && webhookPass) {
      const valid = verifyBasicAuth(req.headers['authorization'], webhookUser, webhookPass);
      if (!valid) {
        res.status(401).json({ ok: false, reason: 'unauthorized' });
        return;
      }
    }

    // ── 2. Parse body ──────────────────────────────────────────────────────

    const rawBody: unknown = req.body;
    const parsed = postmarkPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      this.logger.warn(`Postmark webhook: invalid payload shape — ${parsed.error.message}`);
      res.status(200).json({ ok: false, reason: 'invalid_payload_shape' });
      return;
    }

    const payload: PostmarkPayload = parsed.data;
    const recordType = payload.RecordType;
    const messageId = payload.MessageID ?? 'n/a';

    // ── 3. Route by RecordType ─────────────────────────────────────────────

    const isHardBounce = HARD_BOUNCE_TYPES.has(recordType);
    const isSpamComplaint = SPAM_COMPLAINT_TYPES.has(recordType);
    const engagementStatus = ENGAGEMENT_TYPE_TO_STATUS[recordType];

    // Engagement events (Delivery / Open / Click) advance the send log's
    // status forward but don't write a Suppression. Done before the
    // bounce/complaint suppression branch because they're a separate concern.
    if (engagementStatus) {
      if (!messageId || messageId === 'n/a') {
        this.logger.warn(
          `Postmark webhook: RecordType=${recordType} — missing MessageID; cannot match send log`,
        );
        res.status(200).json({ ok: false, reason: 'missing_message_id' });
        return;
      }
      try {
        const updated = await this.sendLogRepo.advanceStatusByProviderMessageId(
          messageId,
          engagementStatus,
        );
        if (!updated) {
          this.logger.debug(
            `Postmark webhook: RecordType=${recordType} MessageID=${messageId} — no matching send log; skipping`,
          );
        }
      } catch (err) {
        // Same rule as the bounce/complaint branch: NEVER 500 the webhook,
        // Postmark will retry indefinitely on non-2xx and back off our endpoint.
        this.logger.error(
          { err: String(err), recordType, messageId },
          'engagement-event status advance failed',
        );
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (!isHardBounce && !isSpamComplaint) {
      this.logger.debug(
        `Postmark webhook: RecordType=${recordType} MessageID=${messageId} — no-op`,
      );
      res.status(200).json({ ok: true });
      return;
    }

    // ── 4. Validate projectId ──────────────────────────────────────────────

    const projectId = payload.Metadata?.projectId;
    if (!projectId || !UUID_REGEX.test(projectId)) {
      this.logger.warn(
        `Postmark webhook: RecordType=${recordType} MessageID=${messageId} — missing or invalid Metadata.projectId; skipping suppression`,
      );
      res.status(200).json({ ok: false, reason: 'missing_project_id' });
      return;
    }

    // ── 5. Validate email ──────────────────────────────────────────────────

    const email = payload.Email;
    if (!email) {
      this.logger.warn(
        `Postmark webhook: RecordType=${recordType} MessageID=${messageId} projectId=${projectId} — missing Email field; skipping`,
      );
      res.status(200).json({ ok: false, reason: 'missing_email' });
      return;
    }

    // ── 6. Write suppression ───────────────────────────────────────────────

    const status: SuppressionStatus = isHardBounce
      ? SuppressionStatus.hard_bounce
      : SuppressionStatus.complaint;

    await this.suppressionService.suppress({
      projectId,
      email,
      status,
      source: 'postmark_webhook',
      reason: payload.Description ?? null,
    });

    // Mirror the failure into the send log's lifecycle so the benchmarks
    // endpoint counts bounce + complaint volume correctly. No-match is fine
    // (Postmark sends bounces for transactional mail too); we only care
    // when there's a corresponding send log we own.
    if (messageId && messageId !== 'n/a') {
      const sendLogStatus: EmailSendLogStatus = isHardBounce ? 'bounced' : 'complained';
      try {
        await this.sendLogRepo.advanceStatusByProviderMessageId(messageId, sendLogStatus);
      } catch (err) {
        this.logger.error(
          { err: String(err), projectId, messageId, sendLogStatus },
          'send-log status advance failed (non-fatal)',
        );
      }
    }

    this.logger.log(
      `Postmark webhook: suppressed email for projectId=${projectId} RecordType=${recordType} MessageID=${messageId}`,
    );

    // After every bounce / complaint, recompute the project's deliverability
    // rate over the rolling window. If the rate is over its threshold and
    // the project is still active, this flips status -> paused_bounce or
    // paused_spam. Idempotent on already-paused projects. Failure here MUST
    // NOT 500 the webhook — Postmark will retry the webhook indefinitely on
    // non-2xx, which would cause Postmark to back off our endpoint.
    try {
      await this.deliverability.maybeAutoPause(projectId, status);
    } catch (err) {
      this.logger.error(
        { err: String(err), projectId, status },
        'deliverability auto-pause check failed',
      );
    }

    res.status(200).json({ ok: true });
  }
}
