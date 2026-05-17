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
import { ReplyForwarderService } from './reply-forwarder.service.js';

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
    private readonly replyForwarder: ReplyForwarderService,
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
    // Postmark's `sendEmail` API returns the bare GUID as the message ID
    // (which is what we persist on `email_send_logs.provider_message_id`).
    // But the actual `Message-Id` header Postmark adds to outbound emails is
    // `<GUID@mtasv.net>`. When a recipient replies, their MUA copies that into
    // `In-Reply-To: <GUID@mtasv.net>`. We need to strip both:
    //   1. Surrounding angle-brackets: `<…>` → `…`
    //   2. The `@<host>` suffix Postmark appends — keep only what's before `@`.
    //
    // Robust to senders that DON'T append a host (synthetic tests, other providers).
    const rawInReplyTo = inReplyTo ? inReplyTo.trim().replace(/^<|>$/g, '') : null;
    const bareInReplyTo = rawInReplyTo ? rawInReplyTo.split('@')[0] : null;

    let sendLog: Awaited<ReturnType<typeof this.emailSendLogRepository.findByProviderMessageId>> =
      null;

    if (bareInReplyTo) {
      sendLog = await this.emailSendLogRepository.findByProviderMessageId(bareInReplyTo);
    }

    if (!sendLog) {
      this.logger.warn(
        `ReplyService.persistReply: no EmailSendLog found for In-Reply-To="${rawInReplyTo ?? 'n/a'}" (lookup="${bareInReplyTo ?? 'n/a'}") MessageID="${payload.MessageID}" — skipping persistence`,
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

    // NOTE: copilot analysis (tone + intent + draft extraction) used to be
    // fired here as fire-and-forget. The InboundWebhookController now awaits
    // it explicitly between persistReply() and the outbound email.replied
    // webhook emit — that ordering guarantees the customer-visible payload
    // carries the actual classified tone instead of a placeholder. Keep
    // `replyCopilotAnalyser` injected so the unit-test wiring stays stable.
    void this.replyCopilotAnalyser;

    // Forward the reply to the project's settings.replyTo (founder's inbox).
    // Best-effort, fire-and-forget — webhook ack does not depend on the forward.
    void this.replyForwarder.forward(reply.id).catch((err: unknown) => {
      this.logger.warn(
        { replyId: reply.id, err },
        'ReplyService: reply forward fire-and-forget rejected unexpectedly',
      );
    });

    return { skipped: false, replyId: reply.id, draftId: draftId ?? null };
  }
}
