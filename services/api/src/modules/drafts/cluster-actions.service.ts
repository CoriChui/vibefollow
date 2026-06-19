/**
 * ClusterActionsService — bulk operations over an IMPLICIT cluster of drafts,
 * selected by (projectId, triggerRule, status) rather than by an explicit
 * CohortDraft id (that's CohortActionsService's job).
 *
 * Why this exists:
 *   The queue groups trigger-engine drafts that share a (triggerRule, status)
 *   into one ClusterCard. The list view is paginated (50/page), so the
 *   founder may see "50 loaded" while 174 actually match. Looping the
 *   per-draft endpoints over the loaded page would silently leave the
 *   unloaded remainder behind. This service acts on EVERY matching row in
 *   one statement, regardless of what the browser has loaded.
 *
 * Safety:
 *   approve / skip only flip Draft.status — they never send mail. Every
 *   send-time protection (DKIM verification gate, 20/h throttle, quiet
 *   hours) lives in the deadline-cron processor, which runs AFTER a draft
 *   reaches `approved`/`pending`. So a cohort-wide approve introduces NO
 *   new send bypass; the cron still gates each row at fire time.
 *
 * Ownership: every method asserts the founder owns the project before
 * touching any draft.
 */

import {
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DraftStatus, TriggerRule } from '@prisma/client';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';
import { QueueName } from '../../queues/queue-names.js';
import { DRAFTS_DEADLINE_JOB_NAME } from './drafts-deadline.constants.js';
import { BulkClusterActionDto, BulkClusterPostponeDto } from './dto/bulk-cluster-action.dto.js';

/**
 * Allowed SOURCE statuses per action — kept identical to the per-draft lists
 * in DraftActionsService so single-row and cohort-wide bulk agree on what's
 * legal. A cluster represents exactly one status, so we validate that single
 * status up front rather than filtering a mixed set.
 */
const APPROVE_SOURCE: DraftStatus[] = ['pending', 'edited', 'escalated', 'postponed'];
const SKIP_SOURCE: DraftStatus[] = ['pending', 'approved', 'edited', 'escalated', 'postponed'];
const POSTPONE_SOURCE: DraftStatus[] = ['pending', 'escalated'];
const SEND_NOW_SOURCE: DraftStatus[] = ['pending', 'approved', 'edited', 'postponed'];

export interface ClusterActionResult {
  triggerRule: TriggerRule;
  status: DraftStatus;
  /** Number of drafts actually transitioned by this call. */
  affected: number;
}

@Injectable()
export class ClusterActionsService {
  private readonly logger = new Logger(ClusterActionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QueueName.DraftsDeadline) private readonly deadlineQueue: Queue,
  ) {}

  /** Approve every draft matching (projectId, triggerRule, status). */
  async approveCluster(
    founderId: string,
    projectId: string,
    dto: BulkClusterActionDto,
  ): Promise<ClusterActionResult> {
    await this.assertOwnedProject(founderId, projectId);
    this.assertSource(dto.status, APPROVE_SOURCE, 'approve');

    const res = await this.prisma.draft.updateMany({
      where: { projectId, triggerRule: dto.triggerRule, status: dto.status },
      data: { status: DraftStatus.approved },
    });

    this.logger.log(
      { projectId, triggerRule: dto.triggerRule, fromStatus: dto.status, affected: res.count },
      'cluster approved',
    );
    return { triggerRule: dto.triggerRule, status: dto.status, affected: res.count };
  }

  /** Skip every draft matching (projectId, triggerRule, status). */
  async skipCluster(
    founderId: string,
    projectId: string,
    dto: BulkClusterActionDto,
  ): Promise<ClusterActionResult> {
    await this.assertOwnedProject(founderId, projectId);
    this.assertSource(dto.status, SKIP_SOURCE, 'skip');

    const res = await this.prisma.draft.updateMany({
      where: { projectId, triggerRule: dto.triggerRule, status: dto.status },
      data: { status: DraftStatus.skipped, skippedAt: DateTime.utc().toJSDate() },
    });

    this.logger.log(
      { projectId, triggerRule: dto.triggerRule, fromStatus: dto.status, affected: res.count },
      'cluster skipped',
    );
    return { triggerRule: dto.triggerRule, status: dto.status, affected: res.count };
  }

  /**
   * Bump deadline_at by `hours` on every matching draft and flip → postponed.
   * Mirrors CohortActionsService.postponeCohort: no quiet-hours combiner here
   * — the deadline-check cron re-applies the quiet-hours filter on its next
   * tick.
   */
  async postponeCluster(
    founderId: string,
    projectId: string,
    dto: BulkClusterPostponeDto,
  ): Promise<ClusterActionResult> {
    await this.assertOwnedProject(founderId, projectId);
    this.assertSource(dto.status, POSTPONE_SOURCE, 'postpone');

    const now = DateTime.utc();
    const drafts = await this.prisma.draft.findMany({
      where: { projectId, triggerRule: dto.triggerRule, status: dto.status },
      select: { id: true, deadlineAt: true },
    });

    let affected = 0;
    for (const d of drafts) {
      const base =
        d.deadlineAt && d.deadlineAt > now.toJSDate() ? DateTime.fromJSDate(d.deadlineAt) : now;
      const newDeadline = base.plus({ hours: dto.hours }).toJSDate();
      await this.prisma.draft.update({
        where: { id: d.id },
        data: {
          status: DraftStatus.postponed,
          deadlineAt: newDeadline,
          postponedAt: now.toJSDate(),
        },
      });
      affected++;
    }

    this.logger.log(
      { projectId, triggerRule: dto.triggerRule, hours: dto.hours, affected },
      'cluster postponed',
    );
    return { triggerRule: dto.triggerRule, status: dto.status, affected };
  }

  /**
   * Force-send every draft matching (projectId, triggerRule, status) right
   * now, bypassing the autopilot deadline window.
   *
   * Sets:
   *   status     → 'approved'  (founder commitment captured)
   *   deadlineAt → now()       (cron picks up on next tick)
   *   forceSend  → true        (bypasses quiet-hours combiner)
   *
   * Throttle (20/h) and DKIM gate still apply at send time.
   * Mirrors CohortActionsService.sendCohortNow — same field semantics.
   *
   * An off-schedule deadline-cron job is enqueued so the founder sees the
   * auto_sent flip within seconds rather than the next per-minute tick.
   */
  async sendNowCluster(
    founderId: string,
    projectId: string,
    dto: BulkClusterActionDto,
  ): Promise<ClusterActionResult> {
    await this.assertOwnedProject(founderId, projectId);
    this.assertSource(dto.status, SEND_NOW_SOURCE, 'send-now');

    const now = DateTime.utc().toJSDate();
    const res = await this.prisma.draft.updateMany({
      where: { projectId, triggerRule: dto.triggerRule, status: dto.status },
      data: { status: DraftStatus.approved, deadlineAt: now, forceSend: true },
    });

    if (res.count > 0) {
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
          {
            projectId,
            triggerRule: dto.triggerRule,
            err: err instanceof Error ? err.message : String(err),
          },
          'sendNowCluster: off-schedule queue enqueue failed — relying on regular tick',
        );
      }
    }

    this.logger.log(
      { projectId, triggerRule: dto.triggerRule, fromStatus: dto.status, affected: res.count },
      'cluster send-now',
    );
    return { triggerRule: dto.triggerRule, status: dto.status, affected: res.count };
  }

  // ── helpers ────────────────────────────────────────────────────────────

  /** Assert the founder owns the project; 404 (project_not_found) otherwise. */
  private async assertOwnedProject(founderId: string, projectId: string): Promise<void> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, founderId },
      select: { id: true },
    });
    if (!project) {
      throw new NotFoundException({
        errors: [{ code: 'project_not_found', message: 'Project not found.' }],
      });
    }
  }

  /** 422 invalid_transition when the cluster's status can't take this action. */
  private assertSource(status: DraftStatus, allowed: DraftStatus[], action: string): void {
    if (!allowed.includes(status)) {
      throw new UnprocessableEntityException({
        errors: [
          {
            code: 'invalid_transition',
            message: `Cannot bulk ${action} drafts with status '${status}'. Allowed: ${allowed.join(', ')}`,
          },
        ],
      });
    }
  }
}
