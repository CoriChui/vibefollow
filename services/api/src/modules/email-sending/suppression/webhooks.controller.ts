import { Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { DateTime } from 'luxon';
import { z } from 'zod';
import { ConfigService } from '@nestjs/config';
import { EmailSendLogStatus, SuppressionStatus } from '@prisma/client';
import { Public } from '../../auth/decorators/public.decorator.js';
import { DeliverabilityThresholdService } from './deliverability-threshold.service.js';
import { SuppressionService } from './suppression.service.js';
import { EmailSendLogRepository } from '../hallucination-log/email-send-log.repository.js';
import type { Env } from '@ai-revenue-manager/shared';
import { verifyBasicAuth } from '../../../common/basic-auth.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { WebhookEmitter } from '../../webhooks/webhook-emitter.service.js';
import type { SupportedEventType } from '../../webhooks/webhooks.constants.js';

// ---------------------------------------------------------------------------
// Postmark webhook payload schema (partial — only fields we care about)
// ---------------------------------------------------------------------------

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const postmarkPayloadSchema = z.object({
  RecordType: z.string(),
  Email: z.string().email().optional(),
  MessageID: z.string().optional(),
  Description: z.string().optional(),
  // Postmark stamps engagement events with ReceivedAt; bounces use BouncedAt.
  // Both are ISO 8601 strings. Optional because Postmark omits them for some
  // event types and synthetic test payloads may not include them.
  ReceivedAt: z.string().optional(),
  BouncedAt: z.string().optional(),
  // For Click events, Postmark sends the OriginalLink (the URL the user clicked
  // before any tracking redirection). We forward this through to the
  // `email.clicked` outbound webhook so customers can attribute clicks.
  OriginalLink: z.string().optional(),
  // Bounce typing — Postmark surfaces both numeric and string forms depending
  // on RecordType. We only use this to map into the SDK's `bounceType` union.
  Type: z.string().optional(),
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

// Engagement event types that have a matching outbound customer webhook in
// our SDK's WebhookEvent union. Delivery is NOT in the union — Postmark
// emits it but we don't surface it to customers. Bounces are handled in the
// dedicated bounce branch below (different payload shape).
const ENGAGEMENT_TYPE_TO_EVENT: Record<string, SupportedEventType | undefined> = {
  Open: 'email.opened',
  Click: 'email.clicked',
};

// Map Postmark RecordType / Type → SDK bounceType union. Postmark uses
// 'HardBounce' as a RecordType for true hard bounces; 'Bounce' is the
// catch-all parent. SpamComplaint is reported separately and surfaces as
// 'complaint'. Anything else lands on 'unknown'.
function deriveBounceType(
  recordType: string,
  payloadType: string | undefined,
): 'hard' | 'soft' | 'transient' | 'complaint' | 'unknown' {
  if (recordType === 'HardBounce') return 'hard';
  if (recordType === 'SpamComplaint') return 'complaint';
  // RecordType=Bounce: classify by Type subfield when present.
  const t = (payloadType ?? '').toLowerCase();
  if (t.includes('soft') || t.includes('softbounce')) return 'soft';
  if (t.includes('transient')) return 'transient';
  if (t.includes('hard')) return 'hard';
  return 'unknown';
}

/**
 * Normalize an ISO timestamp string to UTC ISO 8601, falling back to `now`
 * when missing or unparseable. Uses Luxon (project policy — never `new
 * Date(string)` for scheduled / event timestamps).
 */
function normaliseIso(raw: string | undefined): string {
  if (raw) {
    const parsed = DateTime.fromISO(raw, { zone: 'utc' });
    if (parsed.isValid) return parsed.toUTC().toISO();
  }
  return DateTime.utc().toISO();
}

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
    private readonly prisma: PrismaService,
    private readonly webhookEmitter: WebhookEmitter,
  ) {}

  /**
   * Look up the externalUserId for a given trackedUserId. Returns null if the
   * row is gone (cascade-delete) — emit branches must handle null gracefully.
   *
   * Kept inline (rather than threaded through the repository) to avoid
   * touching `EmailSendLog`'s return shape, which is consumed in several other
   * code paths.
   */
  private async lookupExternalUserId(trackedUserId: string | null): Promise<string | null> {
    // Returns null when the tracked user no longer exists — REQ-101 audit
    // rows can outlive their TrackedUser (FK is ON DELETE SET NULL), in
    // which case webhook fan-out simply skips.
    if (trackedUserId === null) return null;
    const row = await this.prisma.trackedUser.findUnique({
      where: { id: trackedUserId },
      select: { externalUserId: true },
    });
    return row?.externalUserId ?? null;
  }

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
      let updated: Awaited<ReturnType<typeof this.sendLogRepo.advanceStatusByProviderMessageId>> =
        null;
      try {
        updated = await this.sendLogRepo.advanceStatusByProviderMessageId(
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

      // Fan out the matching customer webhook event (Phase Dev2). Delivery is
      // NOT in the SDK's WebhookEvent union — skip silently. Open / Click are.
      // Emission failure NEVER 500s the webhook: a customer endpoint being
      // down must not back-pressure Postmark's retry loop into our pipeline.
      const eventType = ENGAGEMENT_TYPE_TO_EVENT[recordType];
      if (eventType && updated && updated.draftId) {
        try {
          const externalUserId = await this.lookupExternalUserId(updated.trackedUserId);
          if (externalUserId) {
            if (eventType === 'email.opened') {
              // Fan out email.opened to customer webhook endpoints (Phase Dev2).
              await this.webhookEmitter.emit({
                projectId: updated.projectId,
                eventType: 'email.opened',
                data: {
                  draftId: updated.draftId,
                  projectId: updated.projectId,
                  externalUserId,
                  messageId,
                  openedAt: normaliseIso(payload.ReceivedAt),
                },
              });
            } else if (eventType === 'email.clicked') {
              // Fan out email.clicked to customer webhook endpoints (Phase Dev2).
              await this.webhookEmitter.emit({
                projectId: updated.projectId,
                eventType: 'email.clicked',
                data: {
                  draftId: updated.draftId,
                  projectId: updated.projectId,
                  externalUserId,
                  messageId,
                  url: payload.OriginalLink ?? '',
                  clickedAt: normaliseIso(payload.ReceivedAt),
                },
              });
            }
          } else {
            this.logger.debug(
              { projectId: updated.projectId, trackedUserId: updated.trackedUserId, eventType },
              'webhookEmitter.emit skipped — externalUserId not resolvable',
            );
          }
        } catch (err) {
          this.logger.error(
            {
              err: String(err),
              eventType,
              projectId: updated.projectId,
              messageId,
            },
            'webhookEmitter.emit failed',
          );
        }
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
    let bounceSendLog: Awaited<
      ReturnType<typeof this.sendLogRepo.advanceStatusByProviderMessageId>
    > = null;
    if (messageId && messageId !== 'n/a') {
      const sendLogStatus: EmailSendLogStatus = isHardBounce ? 'bounced' : 'complained';
      try {
        bounceSendLog = await this.sendLogRepo.advanceStatusByProviderMessageId(
          messageId,
          sendLogStatus,
        );
      } catch (err) {
        this.logger.error(
          { err: String(err), projectId, messageId, sendLogStatus },
          'send-log status advance failed (non-fatal)',
        );
      }
    }

    // Fan out email.bounced to customer webhook endpoints (Phase Dev2).
    // Emitted for both HardBounce and SpamComplaint — the SDK's bounceType
    // union covers both via 'hard' / 'complaint'. Emission failure must
    // NEVER 500 the webhook (see Postmark retry caveat above).
    if (bounceSendLog && bounceSendLog.draftId) {
      try {
        const externalUserId = await this.lookupExternalUserId(bounceSendLog.trackedUserId);
        if (externalUserId) {
          await this.webhookEmitter.emit({
            projectId: bounceSendLog.projectId,
            eventType: 'email.bounced',
            data: {
              draftId: bounceSendLog.draftId,
              projectId: bounceSendLog.projectId,
              externalUserId,
              messageId,
              bounceType: deriveBounceType(recordType, payload.Type),
              reason: payload.Description ?? undefined,
              bouncedAt: normaliseIso(payload.BouncedAt ?? payload.ReceivedAt),
            },
          });
        } else {
          this.logger.debug(
            { projectId: bounceSendLog.projectId, trackedUserId: bounceSendLog.trackedUserId },
            'webhookEmitter.emit email.bounced skipped — externalUserId not resolvable',
          );
        }
      } catch (err) {
        this.logger.error(
          {
            err: String(err),
            eventType: 'email.bounced',
            projectId: bounceSendLog.projectId,
            messageId,
          },
          'webhookEmitter.emit failed',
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
