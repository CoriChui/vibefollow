/**
 * EmailSender port — provider-agnostic interface for sending transactional emails.
 *
 * All concrete adapters (PostmarkEmailSender, per-project Nodemailer transports)
 * implement this interface. The symbol EMAIL_SENDER is the DI token for the
 * global fallback sender (Postmark); per-project SMTP transports are produced
 * by SmtpTransportBuilder and are NOT registered as a single provider.
 */

export interface EmailMessage {
  to: string;
  from: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  /** Includes List-Unsubscribe + List-Unsubscribe-Post (RFC 8058). */
  headers: Record<string, string>;
  /** Routed via X-PM-Metadata-* headers for Postmark deliverability webhooks. */
  metadata?: Record<string, string>;
}

export interface SendResult {
  messageId: string;
}

export interface EmailSender {
  send(msg: EmailMessage): Promise<SendResult>;
}

/** DI token for the global fallback email sender (Postmark SMTP relay). */
export const EMAIL_SENDER = Symbol('EMAIL_SENDER');
