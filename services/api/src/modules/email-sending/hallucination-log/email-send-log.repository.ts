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
  /**
   * REQ-101 per-recipient opener audit (cohort plan §3.8). Captured at send
   * time from `Draft.openerContext.opener`. NULL on the `cohort_only`
   * strategy + legacy rows + reply-draft sends.
   */
  openerPrompt?: string | null;
  openerCompletion?: string | null;
  openerConfidence?: number | null;
  /**
   * Resolved merge-tag context applied at materialization (cohort path) or
   * built at send time (per-user path). NULL only for reply-draft sends and
   * legacy rows pre-2026-05-18.
   */
  mergeTagContext?: Record<string, unknown> | null;
  /**
   * A/B subject-line variant that was sent: 'A' = primary (Draft.subject),
   * 'B' = alternative (Draft.subjectAlt). NULL when the draft had no
   * alternative — analytics filters NULLs out so the no-test path doesn't
   * skew the open-rate aggregation.
   */
  subjectVariant?: 'A' | 'B' | null;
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
        openerPrompt: input.openerPrompt ?? null,
        openerCompletion: input.openerCompletion ?? null,
        openerConfidence: input.openerConfidence ?? null,
        mergeTagContext:
          input.mergeTagContext != null
            ? (input.mergeTagContext as Prisma.InputJsonValue)
            : Prisma.JsonNull,
        subjectVariant: input.subjectVariant ?? null,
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
   * Advances the lifecycle status of a send log identified by its provider
   * message id. Called from the deliverability webhook when Postmark fires
   * Delivery / Open / Click / Bounce / Complaint events.
   *
   * Engagement states (sent → delivered → opened → clicked) are FORWARD-ONLY
   * — a duplicate Open after a Click is a no-op so we don't regress an
   * already-clicked email. Terminal failures (bounced, complained) are
   * recorded unconditionally because they're operationally important, even
   * though Postmark's lifecycle should never deliver them after engagement
   * (you can't bounce an email that was already opened).
   *
   * Returns the row that was actually updated (or null if none matched).
   * Caller logs the no-match case — usually means the webhook payload's
   * MessageID corresponds to mail sent by a different system on the same
   * Postmark server (e.g. transactional verification mail).
   */
  async advanceStatusByProviderMessageId(
    providerMessageId: string,
    next: EmailSendLogStatus,
  ): Promise<EmailSendLog | null> {
    // providerMessageId is NOT a unique column in the schema (legacy/null
    // tolerance); use findFirst to mirror the existing lookup pattern.
    const existing = await this.prisma.emailSendLog.findFirst({
      where: { providerMessageId },
    });
    if (!existing) return null;

    if (!shouldAdvance(existing.status, next)) return existing;

    return this.prisma.emailSendLog.update({
      where: { id: existing.id },
      data: { status: next },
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

// Lifecycle-stage ordering for the engagement chain. Bounces / complaints
// are terminal and don't participate in this ordering — they overwrite
// unconditionally (see `advanceStatusByProviderMessageId`).
const ENGAGEMENT_RANK: Partial<Record<EmailSendLogStatus, number>> = {
  sent: 0,
  delivered: 1,
  opened: 2,
  clicked: 3,
};

function shouldAdvance(current: EmailSendLogStatus, next: EmailSendLogStatus): boolean {
  // Terminal failures: always record. They're rare and operationally critical.
  if (next === 'bounced' || next === 'complained') return true;
  const c = ENGAGEMENT_RANK[current];
  const n = ENGAGEMENT_RANK[next];
  if (c === undefined || n === undefined) return false;
  return n > c;
}
