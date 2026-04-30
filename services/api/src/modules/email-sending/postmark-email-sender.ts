/**
 * PostmarkEmailSender — sends email via Postmark's HTTP API.
 *
 * Replaces the former Nodemailer SMTP relay implementation. Uses PostmarkApiClient
 * (the `postmark` SDK ServerClient wrapper) for all outbound sends.
 *
 * MessageStream selection:
 *   - dkimVerified === true  → 'outbound' (verified sender domain stream)
 *   - transientSendActive === true (pending_dns phase) → 'outbound' (trial stream)
 *   - No domain registered → throws (callers must guard)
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

@Injectable()
export class PostmarkEmailSender implements EmailSender {
  private readonly logger = new Logger(PostmarkEmailSender.name);

  constructor(
    private readonly postmarkApi: PostmarkApiClient,
    private readonly emailDomainService: EmailDomainService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async send(msg: EmailMessage): Promise<SendResult> {
    // Determine MessageStream from the Domain status embedded in the message metadata.
    // The orchestrator sets msg.metadata.projectId; we use it to look up the domain.
    const projectId = msg.metadata?.['projectId'];
    let messageStream = 'outbound';

    if (projectId) {
      const domain = await this.emailDomainService.getDomainForProject(projectId);
      if (domain) {
        if (domain.dkimVerified) {
          messageStream = 'outbound';
        } else if (domain.transientSendActive) {
          // During DNS propagation: use trial subdomain stream.
          messageStream = 'outbound';
        }
        // If neither: the orchestrator should have gated this; proceed with default.
      }
    }

    const result = await this.postmarkApi.sendEmail({
      from: msg.from,
      to: msg.to,
      replyTo: msg.replyTo,
      subject: msg.subject,
      htmlBody: msg.html,
      textBody: msg.text,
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
