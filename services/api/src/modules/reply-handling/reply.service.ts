/**
 * ReplyService — persists inbound replies from the Postmark inbound webhook.
 *
 * Responsibility boundary:
 *  - Thread the inbound email back to the originating Draft via In-Reply-To /
 *    providerMessageId lookup on EmailSendLog.
 *  - Persist a Reply row with state='received' and the full raw headers.
 *  - Fire tone analysis asynchronously after the Reply row commits (fire-and-forget).
 *  - Return { skipped, replyId?, draftId? } to the caller.
 */

import { Injectable, Logger } from '@nestjs/common';
import { Reply } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { EmailSendLogRepository } from '../email-sending/hallucination-log/email-send-log.repository.js';
import type { PostmarkInboundPayload } from './dto/postmark-inbound.dto.js';
import { ReplyCopilotAnalyserService } from './reply-copilot-analyser.service.js';

export type PersistReplyResult =
  | { skipped: true; reason: 'no_project_match' | 'no_tracked_user' }
  | { skipped: false; replyId: string; draftId: string | null };

@Injectable()
export class ReplyService {
  private readonly logger = new Logger(ReplyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailSendLogRepository: EmailSendLogRepository,
    private readonly replyCopilotAnalyser: ReplyCopilotAnalyserService,
  ) {}

  /**
   * Persists an inbound reply email.
   *
   * Steps:
   * 1. Extract In-Reply-To from Headers[] and look up the matching EmailSendLog.
   * 2. If no log row matches, return skipped=true / no_project_match.
   * 3. If the log row has no trackedUserId, return skipped=true / no_tracked_user.
   * 4. Create a Reply row with state='received'.
   * 5. Return { skipped: false, replyId, draftId }.
   */
  async persistReply(payload: PostmarkInboundPayload): Promise<PersistReplyResult> {
    // ── 1. Extract threading headers ──────────────────────────────────────────
    const headers = payload.Headers ?? [];

    const inReplyTo = headers.find((h) => h.Name.toLowerCase() === 'in-reply-to')?.Value ?? null;
    const references = headers.find((h) => h.Name.toLowerCase() === 'references')?.Value ?? null;

    // ── 2. Resolve EmailSendLog by In-Reply-To → providerMessageId ───────────
    //
    // Postmark sets the outbound MessageID as the In-Reply-To value on replies.
    // We strip surrounding angle-brackets (<msg-id>) if present.
    const rawInReplyTo = inReplyTo ? inReplyTo.trim().replace(/^<|>$/g, '') : null;

    let sendLog: Awaited<ReturnType<typeof this.emailSendLogRepository.findByProviderMessageId>> =
      null;

    if (rawInReplyTo) {
      sendLog = await this.emailSendLogRepository.findByProviderMessageId(rawInReplyTo);
    }

    if (!sendLog) {
      this.logger.warn(
        `ReplyService.persistReply: no EmailSendLog found for In-Reply-To="${rawInReplyTo ?? 'n/a'}" MessageID="${payload.MessageID}" — skipping persistence`,
      );
      return { skipped: true, reason: 'no_project_match' };
    }

    // ── 3. Validate trackedUser presence ──────────────────────────────────────
    const { projectId, trackedUserId, draftId } = sendLog;

    if (!trackedUserId) {
      this.logger.warn(
        `ReplyService.persistReply: EmailSendLog found but trackedUserId is null for MessageID="${payload.MessageID}" — skipping persistence`,
      );
      return { skipped: true, reason: 'no_tracked_user' };
    }

    // ── 4. Resolve sender email ───────────────────────────────────────────────
    // Use || to fall back on empty string (FromFull.Email may be empty, not just null/undefined)
    const fromEmail = payload.FromFull?.Email || payload.From;

    // ── 5. Persist Reply row ──────────────────────────────────────────────────
    const reply: Reply = await this.prisma.reply.create({
      data: {
        projectId,
        trackedUserId,
        draftId: draftId ?? null,
        providerMessageId: payload.MessageID,
        inReplyTo,
        references,
        fromEmail,
        subject: payload.Subject ?? null,
        bodyText: payload.TextBody ?? '',
        bodyHtml: payload.HtmlBody ?? null,
        // Store the full headers array as JSON for auditability
        headersRaw: headers,
        state: 'received',
        receivedAt: new Date(),
      },
    });

    this.logger.log(
      `ReplyService.persistReply: persisted Reply id=${reply.id} draftId=${draftId ?? 'n/a'} projectId=${projectId}`,
    );

    // Fire copilot analysis asynchronously — fire-and-forget so the webhook returns 200 immediately.
    void this.replyCopilotAnalyser.analyse(reply.id).catch((err: unknown) => {
      this.logger.warn(
        { replyId: reply.id, err },
        'ReplyService: copilot analysis fire-and-forget rejected unexpectedly',
      );
    });

    return { skipped: false, replyId: reply.id, draftId: draftId ?? null };
  }
}
