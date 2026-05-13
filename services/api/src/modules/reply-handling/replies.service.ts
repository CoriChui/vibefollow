/**
 * RepliesService — paginated reads of Reply rows for the founder dashboard.
 *
 * Ownership model:
 *   Every read verifies that the requested project belongs to the requesting founder.
 *   Project ownership is checked via: project.founderId === founderId.
 *   If the project is not found or not owned, throws NotFoundException (404).
 *
 * All DB access is pure Prisma reads — no writes happen here.
 */

import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Reply, ReplyDraft, ReplyDraftStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { ListRepliesQueryDto } from './dto/list-replies.query.dto.js';

/** Draft excerpt attached to a single-reply detail response (from originating Draft). */
export interface DraftExcerpt {
  id: string;
  subject: string | null;
  bodyExcerpt: string;
}

/** Shape of the latest ReplyDraft attached to a reply. */
export interface LatestReplyDraft {
  id: string;
  bodyText: string;
  bodyHtml: string | null;
  status: ReplyDraftStatus;
  generatedAt: Date;
  approvedAt: Date | null;
  providerMessageId: string | null;
}

/** Shape returned by getOne(). */
export interface ReplyDetail {
  reply: Reply;
  draftExcerpt: DraftExcerpt | null;
  latestReplyDraft: LatestReplyDraft | null;
}

/** Reply row in list response — augmented with latestReplyDraft, intent, extractedData. */
export type ReplyListItem = Reply & {
  latestReplyDraft: LatestReplyDraft | null;
};

@Injectable()
export class RepliesService {
  private readonly logger = new Logger(RepliesService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ────────────────────────────────────────────────────────────────────────────
  // List
  // ────────────────────────────────────────────────────────────────────────────

  async listForProject(
    founderId: string,
    projectId: string,
    opts: ListRepliesQueryDto,
  ): Promise<{
    data: ReplyListItem[];
    meta: { pagination: { total: number; offset: number; limit: number } };
  }> {
    await this.assertProjectOwnership(founderId, projectId);

    // Build the where clause from the optional filters. `search` ORs across
    // the three text fields a founder might recognise (sender address,
    // subject line, body); intent and tone are simple equality matches.
    const where: Prisma.ReplyWhereInput = {
      projectId,
      ...(opts.tone !== undefined ? { tone: opts.tone } : {}),
      ...(opts.intent !== undefined ? { intent: opts.intent } : {}),
      ...(opts.search !== undefined && opts.search.trim().length > 0
        ? {
            OR: [
              { fromEmail: { contains: opts.search, mode: 'insensitive' } },
              { subject: { contains: opts.search, mode: 'insensitive' } },
              { bodyText: { contains: opts.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [rawData, total] = await Promise.all([
      this.prisma.reply.findMany({
        where,
        skip: opts.offset,
        take: opts.limit,
        orderBy: { receivedAt: 'desc' },
        include: {
          replyDrafts: {
            orderBy: { generatedAt: 'desc' },
            take: 1,
            where: { status: { not: 'superseded' } },
          },
        },
      }),
      this.prisma.reply.count({ where }),
    ]);

    this.logger.log(
      { founderId, projectId, total, offset: opts.offset, limit: opts.limit },
      'RepliesService.listForProject',
    );

    const data: ReplyListItem[] = rawData.map((reply) => {
      const { replyDrafts, ...replyFields } = reply;
      return {
        ...replyFields,
        latestReplyDraft: replyDrafts[0] ? toLatestReplyDraft(replyDrafts[0]) : null,
      };
    });

    return {
      data,
      meta: { pagination: { total, offset: opts.offset, limit: opts.limit } },
    };
  }

  // ────────────────────────────────────────────────────────────────────────────
  // Get one
  // ────────────────────────────────────────────────────────────────────────────

  async getOne(founderId: string, projectId: string, replyId: string): Promise<ReplyDetail> {
    await this.assertProjectOwnership(founderId, projectId);

    const replyWithDrafts = await this.prisma.reply.findFirst({
      where: { id: replyId, projectId },
      include: {
        replyDrafts: {
          orderBy: { generatedAt: 'desc' },
          take: 1,
          where: { status: { not: 'superseded' } },
        },
      },
    });

    if (!replyWithDrafts) {
      throw new NotFoundException({ code: 'reply_not_found', message: 'Reply not found' });
    }

    const { replyDrafts, ...reply } = replyWithDrafts;
    const latestReplyDraft = replyDrafts[0] ? toLatestReplyDraft(replyDrafts[0]) : null;

    let draftExcerpt: DraftExcerpt | null = null;

    if (reply.draftId) {
      const draft = await this.prisma.draft.findUnique({
        where: { id: reply.draftId },
        select: { id: true, subject: true, bodyText: true },
      });

      if (draft) {
        draftExcerpt = {
          id: draft.id,
          subject: draft.subject,
          bodyExcerpt: draft.bodyText ? draft.bodyText.slice(0, 160) : '',
        };
      }
    }

    this.logger.log({ founderId, projectId, replyId }, 'RepliesService.getOne');

    return { reply, draftExcerpt, latestReplyDraft };
  }

  // ────────────────────────────────────────────────────────────────────────────
  // Internal helpers
  // ────────────────────────────────────────────────────────────────────────────

  private async assertProjectOwnership(founderId: string, projectId: string): Promise<void> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, founderId },
      select: { id: true },
    });

    if (!project) {
      throw new NotFoundException({ code: 'project_not_found', message: 'Project not found' });
    }
  }
}

function toLatestReplyDraft(draft: ReplyDraft): LatestReplyDraft {
  return {
    id: draft.id,
    bodyText: draft.bodyText,
    bodyHtml: draft.bodyHtml,
    status: draft.status,
    generatedAt: draft.generatedAt,
    approvedAt: draft.approvedAt,
    providerMessageId: draft.providerMessageId,
  };
}
