/**
 * DraftActionsService — business logic for founder-driven draft status transitions.
 *
 * Ownership model:
 *   Every action verifies that the draft's project belongs to the requesting founder.
 *   A draft is found via: draft.projectId → project.founderId === founderId.
 *   If the draft is not found or not owned, throws NotFoundException (404).
 *   If the current status does not allow the requested transition, throws
 *   UnprocessableEntityException (422).
 *
 * Transition table:
 *   approve  : pending | edited | escalated → approved  (idempotent if already approved)
 *   edit     : pending | approved | escalated → edited  (writes DraftEditAudit in same tx)
 *   postpone : pending | escalated → postponed          (recomputes deadline_at via combineQuietHours)
 *   skip     : pending | approved | edited | escalated → skipped
 *
 *   `escalated` is the founder-review state — the queue's Needs-review tab
 *   surfaces these drafts specifically so the founder can approve, edit,
 *   postpone, or skip them. Originally omitted from the allowed-status
 *   lists when this module was built; the bug surfaced in production when
 *   the cluster-card's "Approve all" tried to action escalated drafts.
 *
 * Logging:
 *   All actions log the draftId, founderId, and resulting status so that
 *   audit/debugging is possible without querying the DB.
 */

import {
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DateTime } from 'luxon';
import { Draft, DraftStatus, Prisma, ReplyTone, ReplyIntent, ReplyState } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';

/** Snapshot of the most recent Reply attached to a Draft, used by the queue UI. */
export interface DraftListLatestReply {
  id: string;
  tone: ReplyTone | null;
  intent: ReplyIntent | null;
  state: ReplyState;
  receivedAt: Date;
}

/** Draft + the latest attached reply (or null), as returned by listForProject. */
export type DraftWithLatestReply = Draft & {
  latestReply: DraftListLatestReply | null;
  /** Flattened from the included TrackedUser relation. Powers the queue's
   *  per-recipient "in quiet hours ({tz})" hint without a second round-trip. */
  trackedUserTimezone: string | null;
  /** Recipient identity surfaced on the queue row so founders can spot
   *  "wait, why is this going to <X>?" before approve-all. Pulled from
   *  the included TrackedUser relation; null when GeoIP/auth seeded
   *  the user without an email. */
  trackedUserEmail: string | null;
};
import { EditDraftDto } from './dto/edit-draft.dto.js';
import { PostponeDraftDto } from './dto/postpone-draft.dto.js';
import { combineQuietHours } from './quiet-hours.combiner.js';
import { ListDraftsQueryDto } from './dto/list-drafts.query.dto.js';

// Editable draft fields (keys that can appear in EditDraftDto).
type EditableFields = Pick<Draft, 'subject' | 'bodyHtml' | 'bodyText' | 'ctaText' | 'ctaUrl'>;

/** Compute a before/after diff of only the fields that changed. */
function computeDiff(
  before: EditableFields,
  after: Partial<EditableFields>,
): Record<string, { before: unknown; after: unknown }> {
  const diff: Record<string, { before: unknown; after: unknown }> = {};
  for (const key of Object.keys(after) as (keyof EditableFields)[]) {
    if (after[key] !== undefined && after[key] !== before[key]) {
      diff[key] = { before: before[key], after: after[key] };
    }
  }
  return diff;
}

@Injectable()
export class DraftActionsService {
  private readonly logger = new Logger(DraftActionsService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ────────────────────────────────────────────────────────────────────────────
  // List
  // ────────────────────────────────────────────────────────────────────────────

  async listForProject(
    founderId: string,
    projectId: string,
    opts: ListDraftsQueryDto,
  ): Promise<{
    data: DraftWithLatestReply[];
    meta: { pagination: { total: number; offset: number; limit: number } };
  }> {
    // Verify the founder owns this project.
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, founderId },
      select: { id: true },
    });

    if (!project) {
      throw new NotFoundException({ code: 'project_not_found', message: 'Project not found' });
    }

    const where: Prisma.DraftWhereInput = {
      projectId,
      ...(opts.status !== undefined ? { status: opts.status } : {}),
    };

    // R14: include the latest Reply per draft (if any) so the dashboard can
    // render tone + intent pills inline without a per-draft round-trip. We
    // pull just the analysis fields, not the body — body lives in /replies.
    const [rawData, total] = await Promise.all([
      this.prisma.draft.findMany({
        where,
        skip: opts.offset,
        take: opts.limit,
        orderBy: { createdAt: 'asc' },
        include: {
          replies: {
            orderBy: { receivedAt: 'desc' },
            take: 1,
            select: {
              id: true,
              tone: true,
              intent: true,
              state: true,
              receivedAt: true,
            },
          },
          // Recipient identity + timezone flow through to the queue UI:
          //   - timezone powers the per-recipient "in quiet hours
          //     (Asia/Almaty)" hint when the deadline-cron deferred a send,
          //   - email surfaces as a secondary line on the row so founders
          //     can audit who each draft is going to before approve-all.
          //   (Name lives in `traits` JSON — out of scope for the queue
          //    row, surfaced only on the user-profile drawer.)
          trackedUser: { select: { timezone: true, email: true } },
        },
      }),
      this.prisma.draft.count({ where }),
    ]);

    // Flatten relation joins into top-level fields the frontend understands:
    //   - `latestReply` (0-or-1 replies)
    //   - `trackedUserTimezone` / `trackedUserEmail` — pulled from the
    //     tracked_user row included above.
    const data = rawData.map((draftRow) => {
      const { replies, trackedUser, ...rest } = draftRow;
      const latestReply = Array.isArray(replies) && replies.length > 0 ? replies[0] : null;
      return {
        ...rest,
        latestReply,
        trackedUserTimezone: trackedUser?.timezone ?? null,
        trackedUserEmail: trackedUser?.email ?? null,
      };
    });

    return {
      data,
      meta: { pagination: { total, offset: opts.offset, limit: opts.limit } },
    };
  }

  // ────────────────────────────────────────────────────────────────────────────
  // Counts by status (drives the queue tab badges in one round-trip)
  // ────────────────────────────────────────────────────────────────────────────

  /**
   * Per-status row counts for a project, used to populate the queue page's
   * tab badges (Pending / Needs review / Auto-sent / Approved / Postponed /
   * Skipped) on mount without forcing the founder to click into each tab.
   *
   * Returns every status defined on the enum with an explicit zero when no
   * rows match, so the caller never has to fall back. Statuses not surfaced
   * as tabs in the UI (edited, expired, pending_reply) are returned too —
   * the caller is free to ignore them.
   */
  async countsByStatusForProject(
    founderId: string,
    projectId: string,
  ): Promise<Record<DraftStatus, number>> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, founderId },
      select: { id: true },
    });
    if (!project) {
      throw new NotFoundException({ code: 'project_not_found', message: 'Project not found' });
    }

    const grouped = await this.prisma.draft.groupBy({
      by: ['status'],
      where: { projectId },
      _count: { _all: true },
    });

    const counts = Object.values(DraftStatus).reduce<Record<DraftStatus, number>>(
      (acc, status) => {
        acc[status] = 0;
        return acc;
      },
      {} as Record<DraftStatus, number>,
    );
    for (const row of grouped) {
      counts[row.status] = row._count._all;
    }
    return counts;
  }

  // ────────────────────────────────────────────────────────────────────────────
  // Cluster counts (per triggerRule × status)
  // ────────────────────────────────────────────────────────────────────────────

  /**
   * Per (triggerRule, status) row counts for a project. Drives the queue's
   * implicit-cluster labels: each ClusterCard groups one (triggerRule, status)
   * pair, so this is the exact total it should display — independent of how
   * many drafts the paginated list has loaded into the browser.
   */
  async clusterCountsForProject(
    founderId: string,
    projectId: string,
  ): Promise<Array<{ triggerRule: string; status: DraftStatus; count: number }>> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, founderId },
      select: { id: true },
    });
    if (!project) {
      throw new NotFoundException({ code: 'project_not_found', message: 'Project not found' });
    }

    const grouped = await this.prisma.draft.groupBy({
      by: ['triggerRule', 'status'],
      where: { projectId },
      _count: { _all: true },
    });

    return grouped.map((g) => ({
      triggerRule: g.triggerRule,
      status: g.status,
      count: g._count._all,
    }));
  }

  // ────────────────────────────────────────────────────────────────────────────
  // Approve
  // ────────────────────────────────────────────────────────────────────────────

  async approve(founderId: string, draftId: string): Promise<Draft> {
    const draft = await this.findOwned(founderId, draftId);

    // Idempotent if already approved.
    if (draft.status === DraftStatus.approved) {
      return draft;
    }

    const allowedStatuses: DraftStatus[] = [
      DraftStatus.pending,
      DraftStatus.edited,
      DraftStatus.escalated,
    ];
    this.assertTransition(draft.status, allowedStatuses, 'approve');

    const updated = await this.prisma.draft.update({
      where: { id: draftId },
      data: { status: DraftStatus.approved },
    });

    this.logger.log({ draftId, founderId, status: updated.status }, 'draft approved');
    return updated;
  }

  // ────────────────────────────────────────────────────────────────────────────
  // Edit
  // ────────────────────────────────────────────────────────────────────────────

  async edit(founderId: string, draftId: string, dto: EditDraftDto): Promise<Draft> {
    const draft = await this.findOwned(founderId, draftId);

    const allowedStatuses: DraftStatus[] = [
      DraftStatus.pending,
      DraftStatus.approved,
      DraftStatus.escalated,
    ];
    this.assertTransition(draft.status, allowedStatuses, 'edit');

    const before: EditableFields = {
      subject: draft.subject,
      bodyHtml: draft.bodyHtml,
      bodyText: draft.bodyText,
      ctaText: draft.ctaText,
      ctaUrl: draft.ctaUrl,
    };

    const after: Partial<EditableFields> = {};
    if (dto.subject !== undefined) after.subject = dto.subject;
    if (dto.bodyHtml !== undefined) after.bodyHtml = dto.bodyHtml;
    if (dto.bodyText !== undefined) after.bodyText = dto.bodyText;
    if (dto.ctaText !== undefined) after.ctaText = dto.ctaText;
    if (dto.ctaUrl !== undefined) after.ctaUrl = dto.ctaUrl;

    const changes = computeDiff(before, after);
    const now = DateTime.utc().toJSDate();

    const [updated] = await this.prisma.$transaction([
      this.prisma.draft.update({
        where: { id: draftId },
        data: {
          ...after,
          status: DraftStatus.edited,
          editedAt: now,
        },
      }),
      this.prisma.draftEditAudit.create({
        data: {
          draftId,
          founderId,
          changes: changes as Prisma.InputJsonValue,
        },
      }),
    ]);

    this.logger.log({ draftId, founderId, status: updated.status }, 'draft edited');
    return updated;
  }

  // ────────────────────────────────────────────────────────────────────────────
  // Postpone
  // ────────────────────────────────────────────────────────────────────────────

  async postpone(founderId: string, draftId: string, dto: PostponeDraftDto): Promise<Draft> {
    const draft = await this.findOwned(founderId, draftId);

    const allowedStatuses: DraftStatus[] = [DraftStatus.pending, DraftStatus.escalated];
    this.assertTransition(draft.status, allowedStatuses, 'postpone');

    // Fetch the project setting for quiet-hours parameters.
    const project = await this.prisma.project.findUnique({
      where: { id: draft.projectId },
      include: { setting: true },
    });

    const now = DateTime.utc();
    const baseDeadline = now.plus({ hours: dto.hours });

    // Apply quiet-hours combiner using project + no user TZ (TrackedUser.timezone
    // resolved separately; for postpone we use the project window as primary gate).
    const trackedUser = await this.prisma.trackedUser.findUnique({
      where: { id: draft.trackedUserId },
      select: { timezone: true },
    });

    const projectTz = project?.timezone ?? 'UTC';
    const userTz = trackedUser?.timezone ?? null;
    const quietStart = project?.setting?.quietHoursStart ?? 22;
    const quietEnd = project?.setting?.quietHoursEnd ?? 8;

    const newDeadline = combineQuietHours(baseDeadline, projectTz, userTz, quietStart, quietEnd);

    const postponedAt = now.toJSDate();
    const updated = await this.prisma.draft.update({
      where: { id: draftId },
      data: {
        status: DraftStatus.postponed,
        deadlineAt: newDeadline.toJSDate(),
        postponedAt,
      },
    });

    this.logger.log(
      { draftId, founderId, newDeadlineAt: newDeadline.toISO(), status: updated.status },
      'draft postponed',
    );
    return updated;
  }

  // ────────────────────────────────────────────────────────────────────────────
  // Skip
  // ────────────────────────────────────────────────────────────────────────────

  async skip(founderId: string, draftId: string): Promise<Draft> {
    const draft = await this.findOwned(founderId, draftId);

    const allowedStatuses: DraftStatus[] = [
      DraftStatus.pending,
      DraftStatus.approved,
      DraftStatus.edited,
      DraftStatus.escalated,
      DraftStatus.postponed,
    ];
    this.assertTransition(draft.status, allowedStatuses, 'skip');

    const skippedAt = DateTime.utc().toJSDate();
    const updated = await this.prisma.draft.update({
      where: { id: draftId },
      data: {
        status: DraftStatus.skipped,
        skippedAt,
        // Explicitly ensure sentAt is NEVER set on skip.
      },
    });

    this.logger.log({ draftId, founderId, status: updated.status }, 'draft skipped');
    return updated;
  }

  // ────────────────────────────────────────────────────────────────────────────
  // Internal helpers
  // ────────────────────────────────────────────────────────────────────────────

  /** Fetches a draft and verifies it belongs to a project owned by founderId. */
  private async findOwned(founderId: string, draftId: string): Promise<Draft> {
    const draft = await this.prisma.draft.findUnique({
      where: { id: draftId },
    });

    if (!draft) {
      throw new NotFoundException({ code: 'draft_not_found', message: 'Draft not found' });
    }

    // Verify founder owns the project.
    const project = await this.prisma.project.findFirst({
      where: { id: draft.projectId, founderId },
      select: { id: true },
    });

    if (!project) {
      throw new NotFoundException({ code: 'draft_not_found', message: 'Draft not found' });
    }

    return draft;
  }

  /** Throws 422 if currentStatus is not in allowedStatuses. */
  private assertTransition(
    currentStatus: DraftStatus,
    allowedStatuses: DraftStatus[],
    action: string,
  ): void {
    if (!allowedStatuses.includes(currentStatus)) {
      throw new UnprocessableEntityException({
        errors: [
          {
            code: 'invalid_transition',
            message: `Cannot ${action} a draft with status '${currentStatus}'. Allowed: ${allowedStatuses.join(', ')}`,
          },
        ],
      });
    }
  }
}
