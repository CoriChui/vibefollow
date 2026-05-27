/**
 * DraftsDeadlineProcessor — BullMQ processor for the drafts-deadline queue.
 *
 * Fires every minute (registered by DraftsDeadlineScheduler). On each tick:
 *   1. Fetch all active projects.
 *   2. For each project, fetch its Setting.
 *   3. autopilot OFF → expire pending drafts whose deadlineAt <= now.
 *   4. autopilot ON  → apply 20/h throttle + quiet-hours combiner, then
 *      invoke SendOrchestrator.sendDraft() for each due draft.
 *
 * SEAM — feature 08:
 *   Feature 08 sends via SendOrchestrator within this processor; no separate
 *   worker required. The orchestrator handles suppression gate, transactional
 *   EmailSendLog write, Draft.status flip, actual SMTP send, and compensation
 *   on send failure.
 *
 * expiredAt field:
 *   The Draft model does not have an `expiredAt` column in v0. When expiring
 *   drafts (autopilot OFF path), we update `status='expired'` and rely on
 *   the existing `updatedAt` column for the timestamp. Feature task 3 may add
 *   explicit audit columns (expiredAt, editedAt, etc.) in a subsequent migration.
 *
 * Raw SQL for due-draft selection:
 *   We use `prisma.$queryRaw` for the JOIN + ORDER BY + LIMIT query because
 *   Prisma's relation `include` + manual sort does not support applying LIMIT
 *   after the relation join while preserving the correct ordering. Raw SQL
 *   guarantees the budget cap is respected.
 */

import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Prisma } from '@prisma/client';
import { QueueName } from '../../queues/queue-names.js';
import { PrismaService } from '../../database/prisma.service.js';
import { ClockService } from '../../common/clock/clock.service.js';
import { DRAFTS_DEADLINE_JOB_NAME } from './drafts-deadline.constants.js';
import { combineQuietHours } from './quiet-hours.combiner.js';
import { SendOrchestrator } from '../email-sending/send-orchestrator.service.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';
import { computeHourlyBudget } from './throttle/compute-budget.js';
import type { Plan } from '@ai-revenue-manager/shared';

interface DueDraftRow {
  id: string;
  deadline_at: Date;
  tracked_user_id: string;
  user_timezone: string | null;
  force_send: boolean;
}

interface ProjectTickResult {
  projectId: string;
  sent: number;
  expired: number;
  skipped_quiet: number;
  skipped_throttle: number;
  skipped_dkim_not_verified?: number;
  /** Count of drafts whose deadlines were bumped because the project's
   *  CAN-SPAM mailing address is not set. Mirrors the DKIM gate shape. */
  skipped_missing_mailing_address?: number;
}

@Processor(QueueName.DraftsDeadline, { concurrency: 1 })
export class DraftsDeadlineProcessor extends WorkerHost {
  private readonly logger = new Logger(DraftsDeadlineProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly sendOrchestrator: SendOrchestrator,
    private readonly emailDomainService: EmailDomainService,
  ) {
    super();
  }

  async process(
    job: Job,
  ): Promise<{ projectsProcessed: number; totalSent: number; totalExpired: number }> {
    if (job.name !== DRAFTS_DEADLINE_JOB_NAME) {
      this.logger.warn({ jobName: job.name }, 'Unknown job type — discarding');
      return { projectsProcessed: 0, totalSent: 0, totalExpired: 0 };
    }

    // 1. Fetch all active projects.
    // Pause semantics: projects with status != 'active' are excluded. The
    // Project.status enum covers active / paused_bounce / paused_spam / paused_manual.
    // `plan` is included so the per-project tick can resolve its tiered
    // hourly send budget (computeHourlyBudget) without a second roundtrip.
    const projects = await this.prisma.project.findMany({
      where: { status: 'active' },
      select: { id: true, timezone: true, plan: true },
    });

    this.logger.log({ count: projects.length }, 'drafts-deadline tick — projects to evaluate');

    let totalSent = 0;
    let totalExpired = 0;

    for (const project of projects) {
      try {
        const result = await this.processProject(project.id, project.timezone, project.plan);
        totalSent += result.sent;
        totalExpired += result.expired;
        this.logger.log(result, 'project tick completed');
      } catch (err) {
        this.logger.error({ projectId: project.id, err }, 'project tick failed — continuing');
      }
    }

    return { projectsProcessed: projects.length, totalSent, totalExpired };
  }

  private async processProject(
    projectId: string,
    projectTz: string,
    plan: Plan,
  ): Promise<ProjectTickResult> {
    const now = this.clock.nowUtc();
    const result: ProjectTickResult = {
      projectId,
      sent: 0,
      expired: 0,
      skipped_quiet: 0,
      skipped_throttle: 0,
    };

    // 2. Fetch Setting for this project.
    const setting = await this.prisma.setting.findUnique({
      where: { projectId },
    });

    // If no setting exists, defaults apply: autopilot ON, deadline 3h, quiet 22-8.
    const autoSendEnabled = setting?.autoSendEnabled ?? true;
    const quietHoursStart = setting?.quietHoursStart ?? 22;
    const quietHoursEnd = setting?.quietHoursEnd ?? 8;

    // 3a. DKIM gate: autopilot drafts must NEVER fire unless the project domain is
    //     DKIM-verified. Even if autoSendEnabled=true, skip if no domain or unverified.
    //     Test-sends through the transient subdomain remain available (separate path);
    //     this gate only affects the automated cron-driven send.
    const domain = await this.emailDomainService.getDomainForProject(projectId);
    if (!domain || !domain.dkimVerified) {
      // Bump deadline_at for ALL non-terminal drafts whose deadline has passed,
      // not just `pending`. Approved / edited / postponed drafts are also blocked
      // by the DKIM gate (the cron can't actually send them), so leaving their
      // deadlines frozen in the past makes the UI's countdown read "Sending..."
      // forever — a misleading state. Bumping them keeps the countdown moving
      // and the founder-visible status accurate to "queued, waiting for DKIM."
      const now2 = this.clock.nowUtc();
      const nowPlus1h = now2.plus({ hours: 1 });

      const staleDrafts = await this.prisma.draft.findMany({
        where: {
          projectId,
          status: { in: ['pending', 'approved', 'edited', 'postponed'] },
          deadlineAt: { lte: now.toJSDate() },
        },
        select: { id: true, deadlineAt: true },
      });

      for (const draft of staleDrafts) {
        const currentDeadline = draft.deadlineAt
          ? draft.deadlineAt.getTime()
          : now.toJSDate().getTime();
        const bumpedMs = Math.max(nowPlus1h.toMillis(), currentDeadline + 60 * 60 * 1000);
        await this.prisma.draft.update({
          where: { id: draft.id },
          data: { deadlineAt: new Date(bumpedMs) },
        });
      }

      this.logger.log({ projectId, draftCount: staleDrafts.length }, 'skipped_dkim_not_verified');

      result.skipped_dkim_not_verified = staleDrafts.length;
      return result;
    }

    // 3b. CAN-SPAM mailing-address gate: every commercial email must carry
    //     the sender's physical postal address (§ 7704(a)(5)). If the
    //     project's Setting.mailingAddress is blank, defer all stale drafts
    //     by 24h instead of sending without it. Mirrors the DKIM gate shape;
    //     the dashboard surface (settings banner) lives in step 6 of the
    //     email-footer spec.
    const mailingAddress = (setting?.mailingAddress ?? '').trim();
    if (mailingAddress === '') {
      const now2 = this.clock.nowUtc();
      const nowPlus24h = now2.plus({ hours: 24 });

      const staleDrafts = await this.prisma.draft.findMany({
        where: {
          projectId,
          status: { in: ['pending', 'approved', 'edited', 'postponed'] },
          deadlineAt: { lte: now.toJSDate() },
        },
        select: { id: true, deadlineAt: true },
      });

      for (const draft of staleDrafts) {
        const currentDeadline = draft.deadlineAt
          ? draft.deadlineAt.getTime()
          : now.toJSDate().getTime();
        // Bump by 24h: founders typically need at least a day to add their
        // postal address. The cron will re-check on the next tick and unblock
        // automatically once the field is filled in.
        const bumpedMs = Math.max(nowPlus24h.toMillis(), currentDeadline + 24 * 60 * 60 * 1000);
        await this.prisma.draft.update({
          where: { id: draft.id },
          data: { deadlineAt: new Date(bumpedMs) },
        });
      }

      this.logger.log(
        { projectId, draftCount: staleDrafts.length },
        'skipped_missing_mailing_address',
      );

      result.skipped_missing_mailing_address = staleDrafts.length;
      return result;
    }

    // 3. autopilot OFF: expire all pending drafts that are past their deadline.
    if (!autoSendEnabled) {
      const expired = await this.prisma.draft.updateMany({
        where: {
          projectId,
          status: 'pending',
          deadlineAt: { lte: now.toJSDate() },
        },
        data: {
          status: 'expired',
          // NOTE: `expiredAt` column does not exist in v0. We rely on `updatedAt`
          // (auto-updated by Prisma @updatedAt) as the timestamp for the expiry.
          // Feature task 3 may introduce explicit audit columns.
        },
      });
      result.expired = expired.count;
      return result;
    }

    // 4a. Compute hourly throttle. Replaces the legacy
    // HOURLY_SEND_BUDGET=20 const with a composed budget:
    //   base    = plan tier (Trial 20 / Startup 50 / Growing 200 / Scale 500 / Enterprise 2000)
    //   warmup  = Postmark warmup curve, applied while domain is < 21 days verified
    //   health  = bounce/complaint multiplier (halves at 5% bounce / 0.05% complaint,
    //             pauses at 8% / 0.1%) — protects sender reputation automatically.
    // See docs/deliverability-tier-1-2026-05-27.md.
    const oneHourAgo = now.minus({ hours: 1 }).toJSDate();
    const recentlySentCount = await this.prisma.draft.count({
      where: {
        projectId,
        status: 'auto_sent',
        sentAt: { gte: oneHourAgo },
      },
    });

    const budgetResult = await computeHourlyBudget(
      this.prisma,
      { projectId, plan, dkimVerifiedAt: domain.dkimVerifiedAt ?? null },
      now.toJSDate(),
    );
    if (budgetResult.reasons.length > 0) {
      this.logger.log(
        {
          projectId,
          plan,
          budget: budgetResult.budget,
          ceiling: budgetResult.ceiling,
          multiplier: budgetResult.multiplier,
          reasons: budgetResult.reasons,
        },
        'throttle budget composed',
      );
    }
    const budget = budgetResult.budget - recentlySentCount;

    if (budget <= 0) {
      this.logger.log({ projectId, recentlySentCount }, 'throttle budget exhausted — skipping');
      result.skipped_throttle = 1; // sentinel: indicates entire project was throttled
      return result;
    }

    // 4b. Select up to `budget` due drafts ordered by engagement score DESC,
    //     deadline ASC. We use $queryRaw here because Prisma's relation include +
    //     manual sort cannot be combined with LIMIT while preserving JOIN ordering.
    //
    // Status set: every non-terminal draft is sendable when its deadline hits.
    //   - pending   — AI-generated, no founder action; autopilot's default path
    //   - approved  — founder explicitly approved (per-draft Approve, or via
    //                 the cluster's "Approve cluster" bulk action) — MUST send
    //   - edited    — founder rewrote the content (per-draft Edit, or via
    //                 the cluster's "Edit cluster" body refresh) — MUST send
    //   - postponed — deadline was bumped; when the new deadline hits we send
    // Terminal states (auto_sent / skipped / expired) are deliberately absent.
    // Use JS Date directly — Prisma's $queryRaw handles Date serialization to timestamptz.
    const nowDate = now.toJSDate();
    const dueDrafts = await this.prisma.$queryRaw<DueDraftRow[]>`
      SELECT
        d.id,
        d.deadline_at,
        d.tracked_user_id,
        d.force_send,
        tu.timezone AS user_timezone
      FROM drafts d
      JOIN tracked_users tu ON tu.id = d.tracked_user_id
      WHERE
        d.project_id = ${Prisma.sql`${projectId}::uuid`}
        AND d.status IN ('pending', 'approved', 'edited', 'postponed')
        AND d.deadline_at <= ${nowDate}
      ORDER BY tu.engagement_score DESC, d.deadline_at ASC
      LIMIT ${budget}
    `;

    // 4c. Process each due draft.
    for (const draft of dueDrafts) {
      const userTz = draft.user_timezone ?? null;

      // force_send is set by founder-driven "Send now" actions. It bypasses
      // the quiet-hours combiner so a draft whose recipient is in their
      // local 22-08 window still ships. Throttle (already applied via
      // `budget`) and DKIM gate (already applied above) still bound it.
      if (!draft.force_send) {
        // Run quiet-hours combiner: combines project quiet window + user night window.
        const combined = combineQuietHours(now, projectTz, userTz, quietHoursStart, quietHoursEnd);

        if (combined > now) {
          // We are inside a quiet window. Bump deadline_at and skip for this tick.
          await this.prisma.draft.update({
            where: { id: draft.id },
            data: { deadlineAt: combined.toJSDate() },
          });
          result.skipped_quiet++;
          continue;
        }
      }

      // Outside quiet hours — delegate to SendOrchestrator.
      // The orchestrator handles: suppression gate, transactional EmailSendLog write,
      // Draft.status flip to 'auto_sent', actual SMTP send, and compensation on failure.
      try {
        await this.sendOrchestrator.sendDraft(draft.id, { targetStatus: 'auto_sent' });
        result.sent++;
      } catch (err) {
        this.logger.error(
          { draftId: draft.id, err },
          'sendDraft failed — orchestrator compensated; continuing to next draft',
        );
        // The orchestrator's compensation already reverted the draft on failure,
        // so the next tick will retry. Continue to the next draft.
      }
    }

    return result;
  }
}
