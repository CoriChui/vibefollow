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
  recomputedAt: Date | null;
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

    const [emailsSent, draftsQueued, repliesReceived] = await Promise.all([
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
        recomputedAt,
      },
      update: {
        emailsSent,
        draftsQueued,
        repliesReceived,
        recomputedAt,
      },
    });

    this.logger.log(
      { projectId, yearMonth, emailsSent, draftsQueued, repliesReceived },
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

    if (row) {
      return row;
    }

    // Synthetic zero rollup — no DB write
    return {
      id: null,
      projectId,
      yearMonth: resolvedYearMonth,
      emailsSent: 0,
      draftsQueued: 0,
      repliesReceived: 0,
      recomputedAt: null,
    };
  }
}
