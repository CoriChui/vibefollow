/**
 * MonthlyUsageService — computes and retrieves per-project monthly usage rollups.
 *
 * - recomputeForProject: counts emails sent, drafts queued, and replies received
 *   for the current month (in project timezone), then upserts the MonthlyUsage row.
 * - getRollup: returns the MonthlyUsage row for the given month (defaulting to the
 *   current month in project timezone). Returns a synthetic zero rollup if none exists.
 *
 * Month boundaries are always computed in the project's IANA timezone using Luxon.
 */

import { Injectable, Logger } from '@nestjs/common';
import { MonthlyUsage } from '@prisma/client';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';

/** A zero rollup used when no MonthlyUsage row exists for the requested month. */
export interface MonthlyUsageRollup {
  id: string | null;
  projectId: string;
  yearMonth: string;
  emailsSent: number;
  draftsQueued: number;
  repliesReceived: number;
  /** Billable unit — see MonthlyUsage.activeNurturedUsers Prisma docstring. */
  activeNurturedUsers: number;
  recomputedAt: Date | null;
  /**
   * Sender quality, computed live on each getRollup call from email_send_logs
   * status counts in the same month. Rates are 0–1 (multiply by 100 for %).
   * Total sends used as denominator is `emailsSent` for the month.
   */
  senderQuality: {
    /** Hard bounces: invalid recipient. Bad sign — capped at 2% by reputable providers. */
    bouncedCount: number;
    /** Spam complaints — recipient hit "Report spam". Should stay below 0.1%. */
    complainedCount: number;
    /** Bounce rate — bouncedCount / emailsSent (0 when no sends). */
    bounceRate: number;
    /** Complaint rate — complainedCount / emailsSent (0 when no sends). */
    complaintRate: number;
  };
}

@Injectable()
export class MonthlyUsageService {
  private readonly logger = new Logger(MonthlyUsageService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Computes counters for the current calendar month (in project timezone)
   * and upserts the MonthlyUsage row using the unique (projectId, yearMonth) constraint.
   */
  async recomputeForProject(projectId: string): Promise<MonthlyUsage> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { timezone: true },
    });

    const tz = project.timezone;
    const now = DateTime.utc().setZone(tz);
    const monthStart = now.startOf('month');
    const monthEnd = monthStart.plus({ months: 1 });
    const yearMonth = now.toFormat('yyyy-MM');

    const [emailsSent, draftsQueued, repliesReceived, activeNurturedUsers] = await Promise.all([
      this.prisma.emailSendLog.count({
        where: {
          projectId,
          sentAt: {
            gte: monthStart.toJSDate(),
            lt: monthEnd.toJSDate(),
          },
        },
      }),
      this.prisma.draft.count({
        where: {
          projectId,
          createdAt: {
            gte: monthStart.toJSDate(),
            lt: monthEnd.toJSDate(),
          },
        },
      }),
      this.prisma.reply.count({
        where: {
          projectId,
          receivedAt: {
            gte: monthStart.toJSDate(),
            lt: monthEnd.toJSDate(),
          },
        },
      }),
      // ── Active nurtured users ─────────────────────────────────────────
      // The billable unit. Counts TrackedUsers in non-terminal lifecycle
      // stages (signed_up + cancelled + churned + unsubscribed excluded)
      // who received at least one SENT draft inside the month boundary.
      // Drafts in `pending` / `escalated` / `skipped` / `expired` don't
      // count — only what actually went out the door.
      this.prisma.trackedUser.count({
        where: {
          projectId,
          lifecycleStage: {
            in: ['onboarding', 'trial', 'activated', 'converted', 'past_due', 'at_risk'],
          },
          drafts: {
            some: {
              sentAt: {
                gte: monthStart.toJSDate(),
                lt: monthEnd.toJSDate(),
              },
              status: 'auto_sent',
            },
          },
        },
      }),
    ]);

    const recomputedAt = DateTime.utc().toJSDate();

    const row = await this.prisma.monthlyUsage.upsert({
      where: { projectId_yearMonth: { projectId, yearMonth } },
      create: {
        projectId,
        yearMonth,
        emailsSent,
        draftsQueued,
        repliesReceived,
        activeNurturedUsers,
        recomputedAt,
      },
      update: {
        emailsSent,
        draftsQueued,
        repliesReceived,
        activeNurturedUsers,
        recomputedAt,
      },
    });

    this.logger.log(
      { projectId, yearMonth, emailsSent, draftsQueued, repliesReceived, activeNurturedUsers },
      'MonthlyUsage recomputed',
    );

    return row;
  }

  /**
   * Returns the MonthlyUsage row for the given yearMonth (YYYY-MM).
   * If yearMonth is omitted, defaults to the current month in the project's timezone.
   * Returns a synthetic zero rollup (with recomputedAt: null) when no row exists.
   */
  async getRollup(projectId: string, yearMonth?: string): Promise<MonthlyUsageRollup> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { timezone: true },
    });

    const resolvedYearMonth =
      yearMonth ?? DateTime.utc().setZone(project.timezone).toFormat('yyyy-MM');

    const row = await this.prisma.monthlyUsage.findUnique({
      where: { projectId_yearMonth: { projectId, yearMonth: resolvedYearMonth } },
    });

    // ── Live sender-quality aggregation ──────────────────────────────────
    // Uses (project_id, sent_at) index. One query per dashboard load is cheap.
    const senderQuality = await this.computeSenderQuality(
      projectId,
      project.timezone,
      resolvedYearMonth,
    );

    if (row) {
      return { ...row, senderQuality };
    }

    // Synthetic zero rollup — no DB write
    return {
      id: null,
      projectId,
      yearMonth: resolvedYearMonth,
      emailsSent: 0,
      draftsQueued: 0,
      repliesReceived: 0,
      activeNurturedUsers: 0,
      recomputedAt: null,
      senderQuality,
    };
  }

  /**
   * Counts bounced + complained logs for the given month and derives rates
   * over total sends. Splits hard bounces from spam complaints because they
   * have very different operational meaning: bounces flag bad addresses to
   * scrub, complaints flag content/permission issues that get domains blocked.
   *
   * The denominator (total sends) is computed in the SAME query as the bounce
   * and complaint counts so a hot mid-hour window can't inflate the rate by
   * mismatching live bounces against a stale cached `emailsSent` value.
   */
  private async computeSenderQuality(
    projectId: string,
    timezone: string,
    yearMonth: string,
  ): Promise<MonthlyUsageRollup['senderQuality']> {
    const monthStart = DateTime.fromFormat(yearMonth, 'yyyy-MM', { zone: timezone }).startOf(
      'month',
    );
    const monthEnd = monthStart.plus({ months: 1 });

    const counts = await this.prisma.emailSendLog.groupBy({
      by: ['status'],
      where: {
        projectId,
        sentAt: {
          gte: monthStart.toJSDate(),
          lt: monthEnd.toJSDate(),
        },
      },
      _count: { _all: true },
    });

    let bouncedCount = 0;
    let complainedCount = 0;
    let totalSent = 0;
    for (const row of counts) {
      if (row.status === 'bounced') bouncedCount = row._count._all;
      if (row.status === 'complained') complainedCount = row._count._all;
      totalSent += row._count._all;
    }

    return {
      bouncedCount,
      complainedCount,
      bounceRate: totalSent > 0 ? bouncedCount / totalSent : 0,
      complaintRate: totalSent > 0 ? complainedCount / totalSent : 0,
    };
  }
}
