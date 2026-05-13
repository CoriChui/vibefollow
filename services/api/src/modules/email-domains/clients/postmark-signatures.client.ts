/**
 * PostmarkSignaturesClient — manages Postmark Sender Signatures at the account level.
 *
 * Uses POSTMARK_ACCOUNT_TOKEN (account-level).
 * Each project in trial mode gets its own per-project Sender Signature under
 * the operator's pre-verified `*.send.vibefollow.com` parent domain (prod);
 * `*.send.aifollowups.kaonstudio.uk` in local dev.
 *
 * Methods:
 *   POST   /senders             → createSignature
 *   DELETE /senders/{id}        → deleteSignature
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountClient, Errors } from 'postmark';
import type { Env } from '@ai-revenue-manager/shared';
import {
  PostmarkAuthError,
  PostmarkClientError,
  PostmarkNetworkError,
  PostmarkServerError,
} from './postmark-error.js';

export interface CreateSignatureParams {
  /** Full from-address, e.g. `hello@acme.send.vibefollow.com`. */
  fromEmail: string;
  /** Display name, typically the project name. */
  name: string;
  /** Optional reply-to address. */
  replyToEmail?: string;
}

export interface CreateSignatureResult {
  /** Postmark numeric Sender Signature ID. */
  id: number;
  fromEmail: string;
  confirmed: boolean;
}

@Injectable()
export class PostmarkSignaturesClient {
  private readonly logger = new Logger(PostmarkSignaturesClient.name);
  private readonly client: AccountClient | null;

  constructor(private readonly config: ConfigService<Env, true>) {
    const token = this.config.get('POSTMARK_ACCOUNT_TOKEN' as keyof Env, { infer: true });
    if (!token) {
      this.logger.warn(
        'POSTMARK_ACCOUNT_TOKEN is not configured — PostmarkSignaturesClient is disabled.',
      );
      this.client = null;
    } else {
      this.client = new AccountClient(String(token));
    }
  }

  async createSignature(params: CreateSignatureParams): Promise<CreateSignatureResult> {
    this.assertConfigured();
    try {
      const res = await this.client!.createSenderSignature({
        Name: params.name,
        FromEmail: params.fromEmail,
        ReplyToEmail: params.replyToEmail,
      });
      this.logger.log(
        { signatureId: res.ID, fromEmail: params.fromEmail },
        'Postmark sender signature created',
      );
      return {
        id: res.ID,
        fromEmail: res.EmailAddress,
        confirmed: res.Confirmed,
      };
    } catch (err) {
      throw this.translateError(err);
    }
  }

  async deleteSignature(id: number): Promise<void> {
    this.assertConfigured();
    try {
      await this.client!.deleteSenderSignature(id);
      this.logger.log({ signatureId: id }, 'Postmark sender signature deleted');
    } catch (err) {
      throw this.translateError(err);
    }
  }

  private assertConfigured(): void {
    if (!this.client) {
      throw new PostmarkAuthError(
        'PostmarkSignaturesClient: POSTMARK_ACCOUNT_TOKEN is not configured.',
      );
    }
  }

  private translateError(err: unknown): Error {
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
