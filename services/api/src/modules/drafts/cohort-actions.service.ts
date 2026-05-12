/**
 * CohortActionsService — bulk operations on every per-recipient Draft derived
 * from a single CohortDraft row.
 *
 * Why this exists:
 *   When the draft-generation strategy is `cohort_only` or `cohort_with_opener`,
 *   one Sonnet call produces a shared body template (CohortDraft) and the
 *   cohort orchestrator renders one per-recipient Draft per matched user. The
 *   founder's review surface needs to scale with cohorts (O(cohorts) ~ ~tens)
 *   not recipients (O(N) ~ thousands) — so this service exposes "approve all",
 *   "skip all", "postpone all", and "edit + re-render all" against a single
 *   CohortDraft id.
 *
 * Ownership is enforced via Project → Founder: every method asserts the
 * supplied founderId owns the project the cohort belongs to before touching
 * any child Draft.
 *
 * Side-effects are scoped to "drafts that can still change" — `pending`,
 * `approved`, `edited`, `postponed`. Terminal statuses (`auto_sent`,
 * `skipped`, `expired`) are deliberately excluded so a bulk action never
 * resurrects mail that's already sent or already terminally skipped.
 */

import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Draft, DraftStatus, CohortDraft } from '@prisma/client';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';
import { QueueName } from '../../queues/queue-names.js';
import { DRAFTS_DEADLINE_JOB_NAME } from './drafts-deadline.constants.js';
import {
  resolveSubstitutions,
  substituteSubject,
  substituteText,
  substituteHtml,
  type MergeTagContext,
} from '../ai-engine/cohort/merge-tags.js';
import { EditCohortDto } from './dto/edit-cohort.dto.js';

/**
 * Draft statuses that bulk actions may still flip. Terminal states are
 * intentionally absent — `auto_sent` / `skipped` / `expired` rows never
 * change.
 */
const MUTABLE_STATUSES: DraftStatus[] = ['pending', 'approved', 'edited', 'postponed'];

export interface CohortActionResult {
  cohortDraftId: string;
  /** Drafts that were actually mutated by this call. */
  affected: number;
  /** Drafts that matched the cohort but were in a terminal state — unchanged. */
  skipped: number;
}

@Injectable()
export class CohortActionsService {
  private readonly logger = new Logger(CohortActionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QueueName.DraftsDeadline) private readonly deadlineQueue: Queue,
  ) {}

  /**
   * Loads the cohort row + asserts the founder owns its project. Throws
   * NotFoundException if either the cohort row is missing OR the founder
   * doesn't own the parent project (the two are merged into one error to
   * avoid leaking existence of other tenants' cohorts).
   */
  private async loadOwnedCohort(founderId: string, cohortDraftId: string): Promise<CohortDraft> {
    const cohort = await this.prisma.cohortDraft.findFirst({
      where: {
        id: cohortDraftId,
        project: { founderId },
      },
    });
    if (!cohort) {
      throw new NotFoundException({
        errors: [{ code: 'cohort_draft_not_found', message: 'Cohort draft not found.' }],
      });
    }
    return cohort;
  }

  /** Approve every still-mutable child draft of a cohort. */
  async approveCohort(founderId: string, cohortDraftId: string): Promise<CohortActionResult> {
    const cohort = await this.loadOwnedCohort(founderId, cohortDraftId);

    // Approve = flip pending/edited/postponed → approved. Drafts already in
    // `approved` are a no-op (count them as skipped so the caller sees an
    // accurate "affected" count).
    const eligible = MUTABLE_STATUSES.filter((s) => s !== 'approved');
    const [affected, total] = await this.prisma.$transaction([
      this.prisma.draft.updateMany({
        where: { cohortDraftId, status: { in: eligible } },
        data: { status: 'approved' },
      }),
      this.prisma.draft.count({ where: { cohortDraftId } }),
    ]);
    const skipped = total - affected.count;

    this.logger.log(
      { cohortDraftId, projectId: cohort.projectId, affected: affected.count, skipped },
      'cohort approved',
    );
    return { cohortDraftId, affected: affected.count, skipped };
  }

  /** Skip every still-mutable child draft of a cohort. */
  async skipCohort(founderId: string, cohortDraftId: string): Promise<CohortActionResult> {
    const cohort = await this.loadOwnedCohort(founderId, cohortDraftId);
    const now = DateTime.utc().toJSDate();

    const [affected, total] = await this.prisma.$transaction([
      this.prisma.draft.updateMany({
        where: { cohortDraftId, status: { in: MUTABLE_STATUSES } },
        data: { status: 'skipped', skippedAt: now },
      }),
      this.prisma.draft.count({ where: { cohortDraftId } }),
    ]);
    const skipped = total - affected.count;

    this.logger.log(
      { cohortDraftId, projectId: cohort.projectId, affected: affected.count, skipped },
      'cohort skipped',
    );
    return { cohortDraftId, affected: affected.count, skipped };
  }

  /**
   * Bump deadline_at by `hours` on every still-mutable child draft. Mirrors
   * the per-draft postpone path but applied in bulk; no quiet-hours combiner
   * here — the deadline-check cron will re-apply the quiet-hours filter on
   * the next tick.
   */
  async postponeCohort(
    founderId: string,
    cohortDraftId: string,
    hours: number,
  ): Promise<CohortActionResult> {
    const cohort = await this.loadOwnedCohort(founderId, cohortDraftId);
    const now = DateTime.utc();
    // Postpone flips status to `postponed` and adds `hours` to each draft's
    // current deadline_at (or now() if it's already past). The deadline-check
    // cron picks them up at the new deadline.
    const drafts = await this.prisma.draft.findMany({
      where: { cohortDraftId, status: { in: MUTABLE_STATUSES } },
      select: { id: true, deadlineAt: true },
    });

    let affected = 0;
    for (const d of drafts) {
      const base =
        d.deadlineAt && d.deadlineAt > now.toJSDate() ? DateTime.fromJSDate(d.deadlineAt) : now;
      const newDeadline = base.plus({ hours }).toJSDate();
      await this.prisma.draft.update({
        where: { id: d.id },
        data: { status: 'postponed', deadlineAt: newDeadline, postponedAt: now.toJSDate() },
      });
      affected++;
    }

    const total = await this.prisma.draft.count({ where: { cohortDraftId } });
    const skipped = total - affected;
    this.logger.log(
      { cohortDraftId, projectId: cohort.projectId, hours, affected, skipped },
      'cohort postponed',
    );
    return { cohortDraftId, affected, skipped };
  }

  /**
   * Edit the cohort's subject + body templates and re-render every still-
   * mutable child draft. The shared body is the load-bearing piece — opener
   * slots stay untouched so per-recipient personalisation isn't lost.
   *
   * Re-render strategy:
   *   For each child draft in MUTABLE_STATUSES:
   *     1. Re-resolve merge tags from the recipient's TrackedUser snapshot.
   *     2. Substitute subject/body using the NEW cohort templates plus the
   *        previously-rendered opener (preserved from the existing draft so
   *        we don't burn Haiku tokens re-generating per-recipient flair).
   *     3. Flip status → `edited` (per-draft edit semantics) so the cron
   *        knows the founder touched it; existing per-draft edit audits
   *        are not written here — this is a cohort-level audit, not per-draft.
   */
  async editCohort(
    founderId: string,
    cohortDraftId: string,
    dto: EditCohortDto,
  ): Promise<CohortActionResult> {
    const cohort = await this.loadOwnedCohort(founderId, cohortDraftId);

    if (!dto.subjectTemplate && !dto.bodyTextTemplate && !dto.bodyHtmlTemplate) {
      throw new BadRequestException({
        errors: [
          {
            code: 'no_fields_to_edit',
            message:
              'Provide at least one of subjectTemplate / bodyTextTemplate / bodyHtmlTemplate.',
          },
        ],
      });
    }

    // Persist the new templates on the cohort row first.
    const nextSubject = dto.subjectTemplate ?? cohort.subjectTemplate;
    const nextBodyText = dto.bodyTextTemplate ?? cohort.bodyTextTemplate;
    const nextBodyHtml = dto.bodyHtmlTemplate ?? cohort.bodyHtmlTemplate;
    await this.prisma.cohortDraft.update({
      where: { id: cohortDraftId },
      data: {
        subjectTemplate: nextSubject,
        bodyTextTemplate: nextBodyText,
        bodyHtmlTemplate: nextBodyHtml,
      },
    });

    // Re-render each still-mutable child draft. We load the recipient
    // TrackedUser + Project for merge-tag context.
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: cohort.projectId },
      select: { id: true, name: true, timezone: true, founder: { select: { name: true } } },
    });
    const founderFirstName = project.founder?.name?.split(' ')[0] ?? null;

    const drafts = await this.prisma.draft.findMany({
      where: { cohortDraftId, status: { in: MUTABLE_STATUSES } },
      include: { trackedUser: true },
    });

    let affected = 0;
    for (const draft of drafts) {
      const traits = (draft.trackedUser.traits ?? {}) as Record<string, unknown>;
      // Preserve the previously-rendered opener so a re-render after a cohort
      // edit doesn't lose the Haiku flair. The opener was substituted into the
      // body's first paragraph on first render — recover it by reading the
      // first paragraph of the stored body. Empty bodyText is uncommon but
      // possible on legacy rows; fall back to an empty opener so the new
      // template still renders without a stray null.
      const previousOpener = (draft.bodyText ?? '').split('\n\n')[0] ?? '';
      const ctx: MergeTagContext = {
        firstName: traits['first_name'] as string | null,
        displayName: traits['display_name'] as string | null,
        planName: draft.trackedUser.planName,
        email: draft.trackedUser.email,
        daysSinceSignup: Math.max(
          0,
          Math.floor((Date.now() - draft.trackedUser.createdAt.getTime()) / (1000 * 60 * 60 * 24)),
        ),
        lastActionDone: null,
        keyActionsRemaining: [],
        projectName: project.name,
        founderFirstName,
        ctaUrl: cohort.ctaUrl,
        ctaText: cohort.ctaText,
        opener: previousOpener,
      };
      const subs = resolveSubstitutions(ctx);
      await this.prisma.draft.update({
        where: { id: draft.id },
        data: {
          subject: substituteSubject(nextSubject, subs),
          bodyText: substituteText(nextBodyText, subs),
          bodyHtml: substituteHtml(nextBodyHtml, subs),
          status: 'edited',
          editedAt: DateTime.utc().toJSDate(),
        },
      });
      affected++;
    }

    const total = await this.prisma.draft.count({ where: { cohortDraftId } });
    const skipped = total - affected;
    this.logger.log(
      { cohortDraftId, projectId: cohort.projectId, affected, skipped },
      'cohort edited and re-rendered',
    );
    return { cohortDraftId, affected, skipped };
  }

  /**
   * Fire the cluster immediately, bypassing autopilot's deadline window.
   * Sets every still-mutable child draft's status → `approved` (founder
   * commitment captured) AND `deadline_at = now()` so the next deadline-cron
   * tick picks them up. To make the action feel instantaneous, we ALSO
   * enqueue an off-schedule deadline-cron job — the regular per-minute
   * tick would also catch the backdated deadlines, but founders clicking
   * "Send now" expect sub-second latency, not sub-minute.
   *
   * Idempotent: drafts already in terminal states (auto_sent / skipped /
   * expired) are left alone and counted under `skipped` in the result.
   *
   * Quiet hours are explicitly bypassed via `forceSend = true` on each
   * affected child — "now" means now, even if the recipient is in their
   * local 22-08 window. The 20/h throttle + DKIM verification gate still
   * apply; the founder cannot blast through an unverified domain or exceed
   * the per-hour rate cap.
   */
  async sendCohortNow(founderId: string, cohortDraftId: string): Promise<CohortActionResult> {
    const cohort = await this.loadOwnedCohort(founderId, cohortDraftId);
    const now = DateTime.utc().toJSDate();

    const [affected, total] = await this.prisma.$transaction([
      this.prisma.draft.updateMany({
        where: { cohortDraftId, status: { in: MUTABLE_STATUSES } },
        data: { status: 'approved', deadlineAt: now, forceSend: true },
      }),
      this.prisma.draft.count({ where: { cohortDraftId } }),
    ]);
    const skipped = total - affected.count;

    // Off-schedule deadline-cron poke so the founder sees the flip to
    // auto_sent within seconds, not within the next per-minute tick.
    if (affected.count > 0) {
      try {
        await this.deadlineQueue.add(
          DRAFTS_DEADLINE_JOB_NAME,
          {},
          { removeOnComplete: 50, removeOnFail: 100 },
        );
      } catch (err) {
        // Queue enqueue failure is non-fatal — the regular per-minute
        // scheduler will still pick the backdated deadlines up.
        this.logger.warn(
          { cohortDraftId, err: err instanceof Error ? err.message : String(err) },
          'sendCohortNow: off-schedule queue enqueue failed — relying on regular tick',
        );
      }
    }

    this.logger.log(
      { cohortDraftId, projectId: cohort.projectId, affected: affected.count, skipped },
      'cohort send-now',
    );
    return { cohortDraftId, affected: affected.count, skipped };
  }

  /**
   * Aggregated stats for the cohort review surface. Counts only — no
   * per-recipient drill-down here (those are visible by expanding the
   * cohort row to see individual Draft rows).
   *
   * Stats sources:
   *   - recipients : count of all child drafts (any status)
   *   - pending    : drafts still mutable (pending|approved|edited|postponed)
   *   - sent       : drafts in auto_sent
   *   - skipped    : drafts in skipped
   *   - replies    : count of Reply rows linked to any of this cohort's drafts
   */
  async stats(
    founderId: string,
    cohortDraftId: string,
  ): Promise<{
    cohortDraftId: string;
    recipients: number;
    pending: number;
    sent: number;
    skipped: number;
    replies: number;
  }> {
    await this.loadOwnedCohort(founderId, cohortDraftId);

    const drafts = (await this.prisma.draft.findMany({
      where: { cohortDraftId },
      select: { id: true, status: true },
    })) as Pick<Draft, 'id' | 'status'>[];

    const recipients = drafts.length;
    const pending = drafts.filter((d) => MUTABLE_STATUSES.includes(d.status)).length;
    const sent = drafts.filter((d) => d.status === 'auto_sent').length;
    const skipped = drafts.filter((d) => d.status === 'skipped').length;

    const replies = await this.prisma.reply.count({
      where: { draftId: { in: drafts.map((d) => d.id) } },
    });

    return { cohortDraftId, recipients, pending, sent, skipped, replies };
  }
}
