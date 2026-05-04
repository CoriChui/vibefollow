/**
 * ReplyDraftService — approve, skip, edit, and regenerate ReplyDraft rows.
 *
 * Every mutation is wrapped in AgentActionWriter.execute() so an AgentAction row
 * is persisted atomically alongside the mutation.
 *
 * Approve flow:
 *   AgentActionWriter writes AgentAction (toolName=af_approve_reply_draft, status=executed,
 *   afterState.replyDraftId=<id>) BEFORE calling SendOrchestrator.sendReplyDraft.
 *   The orchestrator's REQ-072 guard then reads that row to authorise the send.
 *
 * REQ-072: AI does NOT auto-send. The only path to an outbound reply email is
 *   founder approval via this service, which creates the AgentAction that the
 *   SendOrchestrator guard validates.
 */

import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ReplyIntent } from '@prisma/client';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { SendOrchestrator } from '../email-sending/send-orchestrator.service.js';
import { AgentActionWriter } from '../chat/agent-action-writer.service.js';
import { ReplyCopilotAnalyserService } from './reply-copilot-analyser.service.js';

export interface ApproveResult {
  replyDraftId: string;
  providerMessageId: string;
  emailSendLogId: string;
  agentActionId: string;
}

@Injectable()
export class ReplyDraftService {
  private readonly logger = new Logger(ReplyDraftService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly sendOrchestrator: SendOrchestrator,
    private readonly agentActionWriter: AgentActionWriter,
    private readonly analyser: ReplyCopilotAnalyserService,
  ) {}

  // ────────────────────────────────────────────────────────────────────────────
  // Approve & Send
  // ────────────────────────────────────────────────────────────────────────────

  /**
   * Founder approves a pending ReplyDraft.
   *
   * Flow:
   *   1. Verify project ownership.
   *   2. AgentActionWriter.execute wraps:
   *      a. Load ReplyDraft (must be pending) → beforeState.
   *      b. Mark ReplyDraft.status='approved' + set approvedByFounderId → afterState.
   *      c. Create AgentAction (toolName=af_approve_reply_draft, status=executed,
   *         afterState includes replyDraftId).
   *   3. Call SendOrchestrator.sendReplyDraft — it validates the AgentAction (REQ-072 guard).
   *   4. Update ReplyDraft with providerMessageId + agentActionId.
   */
  async approveAndSend(opts: {
    founderId: string;
    projectId: string;
    replyDraftId: string;
  }): Promise<ApproveResult> {
    await this.projects.getOwned(opts.founderId, opts.projectId);

    // AgentActionWriter atomically captures before/after state + creates AgentAction.
    const { agentActionId } = await this.agentActionWriter.execute({
      surface: 'in_app_chat',
      founderId: opts.founderId,
      projectId: opts.projectId,
      toolName: 'af_approve_reply_draft',
      args: { replyDraftId: opts.replyDraftId },
      beforeStateLoader: async (tx) => {
        const draft = await tx.replyDraft.findFirst({
          where: { id: opts.replyDraftId, projectId: opts.projectId },
        });
        if (!draft) {
          throw new NotFoundException({
            code: 'reply_draft_not_found',
            message: 'Reply draft not found',
          });
        }
        if (draft.status !== 'pending') {
          throw new ForbiddenException({
            code: 'reply_draft_not_pending',
            message: `Reply draft is not pending (status=${draft.status})`,
          });
        }
        return {
          replyDraftId: draft.id,
          replyId: draft.replyId,
          status: draft.status,
        };
      },
      mutator: async (tx, before) => {
        const now = DateTime.utc().toJSDate();
        await tx.replyDraft.update({
          where: { id: opts.replyDraftId },
          data: {
            approvedByFounderId: opts.founderId,
            approvedAt: now,
          },
        });
        return {
          replyDraftId: opts.replyDraftId,
          replyId: before.replyId,
          status: 'approved',
        };
      },
    });

    // Now call SendOrchestrator — REQ-072 guard validates the AgentAction we just created.
    const sendResult = await this.sendOrchestrator.sendReplyDraft(opts.replyDraftId, {
      agentActionId,
    });

    // Persist the providerMessageId + agentActionId back onto the ReplyDraft.
    await this.prisma.replyDraft.update({
      where: { id: opts.replyDraftId },
      data: {
        providerMessageId: sendResult.providerMessageId,
        agentActionId,
        status: 'approved',
      },
    });

    this.logger.log(
      {
        replyDraftId: opts.replyDraftId,
        agentActionId,
        providerMessageId: sendResult.providerMessageId,
      },
      'ReplyDraftService.approveAndSend: reply sent',
    );

    return {
      replyDraftId: opts.replyDraftId,
      providerMessageId: sendResult.providerMessageId,
      emailSendLogId: sendResult.emailSendLogId,
      agentActionId,
    };
  }

  // ────────────────────────────────────────────────────────────────────────────
  // Skip
  // ────────────────────────────────────────────────────────────────────────────

  async skip(opts: {
    founderId: string;
    projectId: string;
    replyDraftId: string;
  }): Promise<{ replyDraftId: string }> {
    await this.projects.getOwned(opts.founderId, opts.projectId);

    await this.agentActionWriter.execute({
      surface: 'in_app_chat',
      founderId: opts.founderId,
      projectId: opts.projectId,
      toolName: 'af_skip_reply_draft',
      args: { replyDraftId: opts.replyDraftId },
      beforeStateLoader: async (tx) => {
        const draft = await tx.replyDraft.findFirst({
          where: { id: opts.replyDraftId, projectId: opts.projectId },
        });
        if (!draft) {
          throw new NotFoundException({
            code: 'reply_draft_not_found',
            message: 'Reply draft not found',
          });
        }
        return { replyDraftId: draft.id, replyId: draft.replyId, status: draft.status };
      },
      mutator: async (tx, before) => {
        const now = DateTime.utc().toJSDate();
        await tx.replyDraft.update({
          where: { id: opts.replyDraftId },
          data: { status: 'skipped' },
        });
        await tx.reply.update({
          where: { id: before.replyId },
          data: { dismissedDraftAt: now },
        });
        return { replyDraftId: opts.replyDraftId, replyId: before.replyId, status: 'skipped' };
      },
    });

    this.logger.log({ replyDraftId: opts.replyDraftId }, 'ReplyDraftService.skip');
    return { replyDraftId: opts.replyDraftId };
  }

  // ────────────────────────────────────────────────────────────────────────────
  // Edit & Save (append-only — BR-3)
  // ────────────────────────────────────────────────────────────────────────────

  async editAndSave(opts: {
    founderId: string;
    projectId: string;
    replyDraftId: string;
    bodyText: string;
  }): Promise<{ newReplyDraftId: string }> {
    await this.projects.getOwned(opts.founderId, opts.projectId);

    let newReplyDraftId!: string;

    await this.agentActionWriter.execute({
      surface: 'in_app_chat',
      founderId: opts.founderId,
      projectId: opts.projectId,
      toolName: 'af_edit_reply_draft',
      args: { replyDraftId: opts.replyDraftId, bodyText: opts.bodyText },
      beforeStateLoader: async (tx) => {
        const draft = await tx.replyDraft.findFirst({
          where: { id: opts.replyDraftId, projectId: opts.projectId },
        });
        if (!draft) {
          throw new NotFoundException({
            code: 'reply_draft_not_found',
            message: 'Reply draft not found',
          });
        }
        return {
          replyDraftId: draft.id,
          replyId: draft.replyId,
          status: draft.status,
          bodyText: draft.bodyText,
        };
      },
      mutator: async (tx, before) => {
        // Supersede the existing draft (BR-3: append-only — old row preserved)
        await tx.replyDraft.update({
          where: { id: opts.replyDraftId },
          data: { status: 'superseded' },
        });
        // Create a new ReplyDraft with the edited bodyText
        const newDraft = await tx.replyDraft.create({
          data: {
            replyId: before.replyId,
            projectId: opts.projectId,
            bodyText: opts.bodyText,
            status: 'pending',
          },
        });
        newReplyDraftId = newDraft.id;
        return {
          oldReplyDraftId: opts.replyDraftId,
          newReplyDraftId: newDraft.id,
          replyId: before.replyId,
          status: 'pending',
        };
      },
    });

    this.logger.log(
      { oldReplyDraftId: opts.replyDraftId, newReplyDraftId },
      'ReplyDraftService.editAndSave',
    );
    return { newReplyDraftId };
  }

  // ────────────────────────────────────────────────────────────────────────────
  // Regenerate
  // ────────────────────────────────────────────────────────────────────────────

  async regenerate(opts: {
    founderId: string;
    projectId: string;
    replyId: string;
  }): Promise<{ replyDraftId: string; bodyText: string; intent: ReplyIntent }> {
    await this.projects.getOwned(opts.founderId, opts.projectId);

    // Supersede all existing ReplyDrafts for this reply before requesting a new one.
    await this.agentActionWriter.execute({
      surface: 'in_app_chat',
      founderId: opts.founderId,
      projectId: opts.projectId,
      toolName: 'af_compose_reply_draft',
      args: { replyId: opts.replyId },
      beforeStateLoader: async (tx) => {
        const existingDrafts = await tx.replyDraft.findMany({
          where: { replyId: opts.replyId, projectId: opts.projectId },
          select: { id: true, status: true },
        });
        return { replyId: opts.replyId, existingDraftIds: existingDrafts.map((d) => d.id) };
      },
      mutator: async (tx, before) => {
        // Mark all existing ReplyDrafts as superseded
        if (before.existingDraftIds.length > 0) {
          await tx.replyDraft.updateMany({
            where: { id: { in: before.existingDraftIds } },
            data: { status: 'superseded' },
          });
        }
        return { replyId: opts.replyId, supersededIds: before.existingDraftIds };
      },
    });

    // Now call analyser.draftOnly to generate the new ReplyDraft via a fresh Haiku call.
    const result = await this.analyser.draftOnly(opts.replyId);

    this.logger.log(
      { replyId: opts.replyId, newReplyDraftId: result.replyDraftId },
      'ReplyDraftService.regenerate',
    );

    return {
      replyDraftId: result.replyDraftId,
      bodyText: result.bodyText,
      intent: result.intent as ReplyIntent,
    };
  }
}
