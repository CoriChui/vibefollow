/**
 * PostmarkEmailSender — sends email via Postmark's SMTP relay using Nodemailer.
 *
 * Transport: smtp.postmarkapp.com:587 with STARTTLS.
 * Postmark uses the same server token as both username and password.
 *
 * Metadata → X-PM-Metadata-<key> headers: Postmark routes these through to
 * deliverability webhooks so bounces/complaints can be correlated back to a
 * project. Always attach X-PM-Metadata-projectId.
 *
 * If POSTMARK_SERVER_TOKEN is absent (allowed in dev), the constructor stores
 * null and send() throws a descriptive error rather than crashing the process.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport/index.js';
import type { Env } from '@ai-revenue-manager/shared';
import type { EmailMessage, EmailSender, SendResult } from './email-sender.port.js';

@Injectable()
export class PostmarkEmailSender implements EmailSender {
  private readonly logger = new Logger(PostmarkEmailSender.name);
  private readonly transport: nodemailer.Transporter<SMTPTransport.SentMessageInfo> | null;

  constructor(private readonly config: ConfigService<Env, true>) {
    const token = this.config.get('POSTMARK_SERVER_TOKEN', { infer: true });

    if (!token) {
      this.logger.warn(
        'POSTMARK_SERVER_TOKEN is not configured — Postmark sender is disabled. ' +
          'Per-project SMTP transports will still work.',
      );
      this.transport = null;
      return;
    }

    this.transport = nodemailer.createTransport({
      host: 'smtp.postmarkapp.com',
      port: 587,
      secure: false,
      auth: {
        user: token,
        pass: token,
      },
    });
  }

  async send(msg: EmailMessage): Promise<SendResult> {
    if (!this.transport) {
      throw new Error(
        'PostmarkEmailSender: POSTMARK_SERVER_TOKEN is not configured. ' +
          'Configure it or use a per-project SMTP transport.',
      );
    }

    // Translate metadata → X-PM-Metadata-* headers (Postmark convention).
    const metadataHeaders: Record<string, string> = {};
    if (msg.metadata) {
      for (const [key, value] of Object.entries(msg.metadata)) {
        metadataHeaders[`X-PM-Metadata-${key}`] = value;
      }
    }

    // Merge explicit headers (List-Unsubscribe, etc.) with metadata headers.
    const allHeaders: Record<string, string> = {
      ...msg.headers,
      ...metadataHeaders,
    };

    const info: SMTPTransport.SentMessageInfo = await this.transport.sendMail({
      from: msg.from,
      to: msg.to,
      replyTo: msg.replyTo,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      headers: allHeaders,
    });

    const messageId: string = info.messageId;

    this.logger.log({ to: msg.to, messageId }, 'Email sent via Postmark');

    return { messageId };
  }
}
