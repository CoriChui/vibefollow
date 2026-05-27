/**
 * ReplyForwarderService — forwards inbound replies to the project's
 * `settings.replyTo` so the founder reads them in their own inbox.
 *
 * Why this exists:
 *   Outbound autopilot emails set Reply-To to a Postmark inbound alias
 *   (see reply-to-alias.util.ts) so the AI observes replies via webhook
 *   (tone classification, auto-pause on negative tone). But the founder
 *   still wants the reply in their inbox — that's this service.
 *
 * Trigger point:
 *   ReplyService.persistReply calls forward(replyId) fire-and-forget
 *   after committing the Reply row.
 *
 * Forward shape:
 *   From:      project's verified domain — e.g. `replies@<domain>`
 *   To:        settings.replyTo
 *   Reply-To:  the original sender's email (so founder hitting Reply on
 *              the forward goes direct to the recipient — REQ-072 boundary,
 *              AI is NOT in the path of founder-to-recipient replies)
 *   Subject:   `[Reply from <sender>] <original subject>`
 *   Body:      "{sender} replied to your follow-up:\n\n{original body}"
 *
 * Failure mode:
 *   This service is best-effort. Failure to forward is logged but does NOT
 *   undo the inbound reply persistence or webhook ack — those have already
 *   committed. A retry mechanism is out of scope for MVP.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';
import { EMAIL_SENDER, type EmailSender } from '../email-sending/email-sender.port.js';

@Injectable()
export class ReplyForwarderService {
  private readonly logger = new Logger(ReplyForwarderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailDomainService: EmailDomainService,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
  ) {}

  async forward(replyId: string): Promise<{ forwarded: boolean; reason?: string }> {
    const reply = await this.prisma.reply.findUnique({
      where: { id: replyId },
      include: {
        project: { include: { setting: true } },
      },
    });

    if (!reply) {
      return { forwarded: false, reason: 'reply_not_found' };
    }

    const replyTo = reply.project.setting?.replyTo ?? null;
    if (!replyTo) {
      this.logger.log(
        { replyId, projectId: reply.projectId },
        'ReplyForwarderService: project has no settings.replyTo — skipping forward',
      );
      return { forwarded: false, reason: 'no_reply_to_configured' };
    }

    const domain = await this.emailDomainService.getDomainForProject(reply.projectId);
    if (!domain || !domain.dkimVerified) {
      this.logger.warn(
        { replyId, projectId: reply.projectId },
        'ReplyForwarderService: domain unverified — skipping forward to avoid sending from unverified domain',
      );
      return { forwarded: false, reason: 'domain_not_verified' };
    }

    const fromAddress = `replies@${domain.name}`;
    const subjectBase = reply.subject?.trim() || '(no subject)';
    const subject = `[Reply from ${reply.fromEmail}] ${subjectBase}`;

    const originalText = reply.bodyText || '(no plain-text body)';
    const headerLine = `${reply.fromEmail} replied to your follow-up:`;
    const text = `${headerLine}\n\n${originalText}\n`;

    const originalHtml = reply.bodyHtml || `<p>${escapeHtml(originalText)}</p>`;
    const html =
      `<p style="color:#666;font-size:13px;margin-bottom:16px">` +
      `<strong>${escapeHtml(reply.fromEmail)}</strong> replied to your follow-up:` +
      `</p>${originalHtml}`;

    try {
      const result = await this.sender.send({
        to: replyTo,
        from: fromAddress,
        replyTo: reply.fromEmail,
        subject,
        html,
        text,
        headers: {},
        metadata: {
          projectId: reply.projectId,
          replyId: reply.id,
          kind: 'reply_forward',
          // Forward to the founder is a 1:1 system notification — route
          // through the transactional `outbound` stream, not broadcast.
          triggerRule: 'reply',
        },
      });

      this.logger.log(
        { replyId, projectId: reply.projectId, forwardMessageId: result.messageId },
        'ReplyForwarderService: forwarded inbound reply to project replyTo',
      );

      return { forwarded: true };
    } catch (err) {
      this.logger.error(
        { replyId, projectId: reply.projectId, err },
        'ReplyForwarderService: failed to forward reply — best-effort, not retried',
      );
      return { forwarded: false, reason: 'send_failed' };
    }
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
