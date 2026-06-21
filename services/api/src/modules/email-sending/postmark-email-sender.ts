/**
 * PostmarkEmailSender — sends email via Postmark's HTTP API.
 *
 * Replaces the former Nodemailer SMTP relay implementation. Uses PostmarkApiClient
 * (the `postmark` SDK ServerClient wrapper) for all outbound sends.
 *
 * MessageStream selection (Deliverability Tier 1, 2026-05-27):
 *   - draft.triggerRule ∈ TRANSACTIONAL_TRIGGERS  → 'outbound'
 *     (payment_failed dunning, account_verification, password_reset, reply)
 *   - everything else                              → POSTMARK_BROADCAST_STREAM
 *     (welcome, onboarding_stall, churn_signal, re_engagement, …)
 *
 * Why: sending lifecycle mail on the transactional stream poisons the
 * transactional reputation pool — a single complaint on a `welcome`
 * then degrades inbox placement for critical `payment_failed` dunning.
 *
 * Pre-Tier-1 behaviour hardcoded `outbound` for everything; see
 * docs/deliverability-tier-1-2026-05-27.md for the full rationale.
 *
 * List-Unsubscribe headers from EmailRendererService are preserved verbatim (FAIL-CLOSED).
 * Tracking flags (TrackOpens + TrackLinks) are set for deliverability telemetry (REQ-066).
 *
 * Metadata → forwarded as-is to PostmarkApiClient (maps to X-PM-Metadata-* headers).
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Models } from 'postmark';
import type { Env } from '@ai-revenue-manager/shared';
import type { EmailMessage, EmailSender, SendResult } from './email-sender.port.js';
import { PostmarkApiClient } from '../email-domains/clients/postmark-api.client.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';
import { selectPostmarkStream } from './postmark-stream-selector.js';
import {
  applyBroadcastUnsubscribePlaceholder,
  unsubscribeUrlFromHeader,
} from './postmark-unsubscribe-placeholder.js';

@Injectable()
export class PostmarkEmailSender implements EmailSender {
  private readonly logger = new Logger(PostmarkEmailSender.name);

  constructor(
    private readonly postmarkApi: PostmarkApiClient,
    // Kept in scope for future per-domain stream selection (e.g. routing
    // a high-volume tenant to its own broadcast stream). Unused after
    // Tier-1 simplification but cheap to keep wired.

    private readonly _emailDomainService: EmailDomainService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async send(msg: EmailMessage): Promise<SendResult> {
    // Stream selection — drives Postmark reputation isolation.
    // The renderer threads `triggerRule` through metadata; the selector
    // returns either `outbound` (transactional) or the configured
    // broadcast stream (lifecycle / marketing).
    //
    // Note: the prior implementation used the Domain status (verified
    // vs transient) to pick a stream and always returned `outbound`,
    // which meant every lifecycle email shared the transactional
    // reputation pool. See docs/deliverability-tier-1-2026-05-27.md.
    const broadcastStream = this.config.get('POSTMARK_BROADCAST_STREAM', { infer: true });
    const triggerRule = msg.metadata?.['triggerRule'];
    const messageStream = selectPostmarkStream(triggerRule, broadcastStream);

    // Broadcast-stream de-duplication: Postmark auto-appends its own
    // unsubscribe footer to broadcast messages unless the body already
    // contains the `{{{ pm:unsubscribe }}}` placeholder. Our render
    // pipeline already emits a compliant footer link, so on broadcast we
    // swap that link for the placeholder — Postmark then renders exactly
    // one link at our footer's position and suppresses its append. The
    // RFC 8058 List-Unsubscribe header (our token URL) is left untouched.
    // Transactional (`outbound`) sends do not auto-append and keep the
    // real token URL in the body.
    let { html: htmlBody, text: textBody } = { html: msg.html, text: msg.text };
    if (messageStream === broadcastStream) {
      const unsubscribeUrl = unsubscribeUrlFromHeader(msg.headers?.['List-Unsubscribe']);
      ({ html: htmlBody, text: textBody } = applyBroadcastUnsubscribePlaceholder(
        msg.html,
        msg.text,
        unsubscribeUrl,
      ));
    }

    const result = await this.postmarkApi.sendEmail({
      from: msg.from,
      to: msg.to,
      replyTo: msg.replyTo,
      subject: msg.subject,
      htmlBody,
      textBody,
      headers: msg.headers,
      metadata: msg.metadata,
      messageStream,
      trackOpens: true,
      trackLinks: Models.LinkTrackingOptions.HtmlAndText,
    });

    this.logger.log(
      { to: msg.to, messageId: result.messageId },
      'Email sent via Postmark HTTP API',
    );

    return { messageId: result.messageId };
  }
}
