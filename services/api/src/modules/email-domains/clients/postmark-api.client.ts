/**
 * PostmarkApiClient — thin wrapper around the official `postmark` SDK's ServerClient.
 *
 * Uses X-Postmark-Server-Token authentication (handled internally by the SDK).
 * Translates SDK errors into typed PostmarkError subclasses defined in postmark-error.ts.
 *
 * Note: MessageStream should be set per-project on the outbound message.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ServerClient } from 'postmark';
import { Errors, Models } from 'postmark';
import type { Env } from '@ai-revenue-manager/shared';
import {
  PostmarkAuthError,
  PostmarkClientError,
  PostmarkInactiveRecipientError,
  PostmarkNetworkError,
  PostmarkServerError,
} from './postmark-error.js';

export interface SendEmailParams {
  from: string;
  to: string;
  subject: string;
  htmlBody: string;
  textBody: string;
  headers?: Record<string, string>;
  metadata?: Record<string, string>;
  messageStream?: string;
  replyTo?: string;
  trackOpens?: boolean;
  trackLinks?: Models.LinkTrackingOptions;
}

export interface SendEmailResult {
  messageId: string;
  to: string;
  submittedAt: string;
}

@Injectable()
export class PostmarkApiClient {
  private readonly logger = new Logger(PostmarkApiClient.name);
  private readonly client: ServerClient | null;

  constructor(private readonly config: ConfigService<Env, true>) {
    const token = this.config.get('POSTMARK_SERVER_TOKEN', { infer: true });
    if (!token) {
      this.logger.warn('POSTMARK_SERVER_TOKEN is not configured — PostmarkApiClient is disabled.');
      this.client = null;
    } else {
      this.client = new ServerClient(token);
    }
  }

  async sendEmail(params: SendEmailParams): Promise<SendEmailResult> {
    if (!this.client) {
      throw new PostmarkAuthError('PostmarkApiClient: POSTMARK_SERVER_TOKEN is not configured.');
    }

    // Convert flat header map to Postmark Header[] array.
    const headers: Models.Header[] = params.headers
      ? Object.entries(params.headers).map(([Name, Value]) => ({ Name, Value }))
      : [];

    // Convert flat metadata map to Postmark Metadata hash.
    const metadata: Record<string, string> | undefined = params.metadata ?? undefined;

    try {
      const response = await this.client.sendEmail({
        From: params.from,
        To: params.to,
        Subject: params.subject,
        HtmlBody: params.htmlBody,
        TextBody: params.textBody,
        Headers: headers,
        Metadata: metadata,
        MessageStream: params.messageStream,
        ReplyTo: params.replyTo,
        TrackOpens: params.trackOpens,
        TrackLinks: params.trackLinks,
      });

      this.logger.log(
        { to: params.to, messageId: response.MessageID },
        'Email sent via Postmark HTTP API',
      );

      return {
        messageId: response.MessageID,
        to: response.To ?? params.to,
        submittedAt: response.SubmittedAt,
      };
    } catch (err) {
      throw this.translateError(err);
    }
  }

  private translateError(err: unknown): Error {
    if (err instanceof Errors.InactiveRecipientsError) {
      // Extract first inactive recipient address or fall back to generic label.
      const recipient = err.recipients?.[0] ?? 'unknown';
      return new PostmarkInactiveRecipientError(recipient, err.message);
    }
    if (err instanceof Errors.InvalidAPIKeyError) {
      return new PostmarkAuthError(err.message);
    }
    if (
      err instanceof Errors.InternalServerError ||
      err instanceof Errors.ServiceUnavailablerError
    ) {
      return new PostmarkServerError(err.message, err.statusCode);
    }
    if (err instanceof Errors.HttpError) {
      return new PostmarkClientError(err.message, err.statusCode, err.code);
    }
    if (err instanceof Error) {
      return new PostmarkNetworkError(err.message, err);
    }
    return new PostmarkNetworkError(String(err));
  }
}
