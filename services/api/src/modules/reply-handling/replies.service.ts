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
import { Reply, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { ListRepliesQueryDto } from './dto/list-replies.query.dto.js';

/** Draft excerpt attached to a single-reply detail response. */
export interface DraftExcerpt {
  id: string;
  subject: string | null;
  bodyExcerpt: string;
}

/** Shape returned by getOne(). */
export interface ReplyDetail {
  reply: Reply;
  draftExcerpt: DraftExcerpt | null;
}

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
    data: Reply[];
    meta: { pagination: { total: number; offset: number; limit: number } };
  }> {
    await this.assertProjectOwnership(founderId, projectId);

    const where: Prisma.ReplyWhereInput = {
      projectId,
      ...(opts.tone !== undefined ? { tone: opts.tone } : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.reply.findMany({
        where,
        skip: opts.offset,
        take: opts.limit,
        orderBy: { receivedAt: 'desc' },
      }),
      this.prisma.reply.count({ where }),
    ]);

    this.logger.log(
      { founderId, projectId, total, offset: opts.offset, limit: opts.limit },
      'RepliesService.listForProject',
    );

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

    const reply = await this.prisma.reply.findFirst({
      where: { id: replyId, projectId },
    });

    if (!reply) {
      throw new NotFoundException({ code: 'reply_not_found', message: 'Reply not found' });
    }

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

    return { reply, draftExcerpt };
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
