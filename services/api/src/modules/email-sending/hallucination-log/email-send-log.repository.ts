/**
 * EmailSendLogRepository — thin Prisma wrapper for the EmailSendLog table.
 *
 * The orchestrator drives the transaction: createWithinTransaction() accepts
 * the Prisma tx client (an interactive transaction callback argument), so the
 * log write and Draft.status flip are atomic.
 *
 * deleteById() is used for compensation rollback when the email send fails
 * after the transaction has committed.
 */

import { Injectable } from '@nestjs/common';
import { EmailSendLog, EmailSendLogStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service.js';

export interface CreateEmailSendLogInput {
  /** draftId XOR replyDraftId must be set — enforced by CHECK constraint. */
  draftId?: string | null;
  replyDraftId?: string | null;
  projectId: string;
  trackedUserId: string;
  toEmail: string;
  status: EmailSendLogStatus;
  prompt: Record<string, unknown>;
  retrievedChunks: unknown[];
  llmReasoning: string;
  confidenceScore: number;
  providerMessageId?: string;
  sentAt: Date;
}

@Injectable()
export class EmailSendLogRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Creates an EmailSendLog row within an already-open Prisma transaction.
   *
   * The `tx` parameter is the interactive transaction client (the argument
   * passed to the callback by prisma.$transaction(async (tx) => ...)).
   */
  async createWithinTransaction(
    tx: Prisma.TransactionClient,
    input: CreateEmailSendLogInput,
  ): Promise<EmailSendLog> {
    return tx.emailSendLog.create({
      data: {
        draftId: input.draftId ?? null,
        replyDraftId: input.replyDraftId ?? null,
        projectId: input.projectId,
        trackedUserId: input.trackedUserId,
        toEmail: input.toEmail,
        status: input.status,
        prompt: input.prompt as Prisma.InputJsonValue,
        retrievedChunks: input.retrievedChunks as Prisma.InputJsonValue,
        llmReasoning: input.llmReasoning,
        confidenceScore: input.confidenceScore,
        providerMessageId: input.providerMessageId,
        sentAt: input.sentAt,
      },
    });
  }

  /**
   * Deletes an EmailSendLog row by its ID.
   * Used for compensation rollback when sender.send() fails after the
   * transaction that created the log row has already committed.
   */
  async deleteById(id: string): Promise<void> {
    await this.prisma.emailSendLog.delete({ where: { id } });
  }

  /**
   * Finds an existing EmailSendLog for a given draftId (used for idempotency check).
   */
  async findByDraftId(draftId: string): Promise<EmailSendLog | null> {
    return this.prisma.emailSendLog.findUnique({ where: { draftId } });
  }

  /**
   * Persists the provider-assigned message ID (e.g. Postmark's MessageID) after a
   * successful send. Called outside any transaction — the email already left, so a
   * failure here must NOT cause a retry. Callers should catch and log any error.
   */
  async updateProviderMessageId(id: string, providerMessageId: string): Promise<void> {
    await this.prisma.emailSendLog.update({
      where: { id },
      data: { providerMessageId },
    });
  }

  /**
   * Finds an existing EmailSendLog for a given replyDraftId (used for idempotency check).
   */
  async findByReplyDraftId(replyDraftId: string): Promise<EmailSendLog | null> {
    return this.prisma.emailSendLog.findUnique({ where: { replyDraftId } });
  }

  /**
   * Looks up an EmailSendLog by the provider-assigned message ID.
   * Used by the reply-handling module to thread inbound replies back to the
   * originating draft (via the In-Reply-To header).
   */
  async findByProviderMessageId(providerMessageId: string): Promise<EmailSendLog | null> {
    return this.prisma.emailSendLog.findFirst({ where: { providerMessageId } });
  }
}
