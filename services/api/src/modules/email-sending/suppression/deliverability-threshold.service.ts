/**
 * DeliverabilityThresholdService
 *
 * Runs after each Postmark deliverability webhook (bounce or complaint) to
 * check whether the project's running bounce / spam rate has crossed the
 * auto-pause threshold. When it has, flips `project.status` to
 * `paused_bounce` or `paused_spam`. The trigger-rules processor and the
 * lifecycle sweeper both filter on `status='active'`, so this stops
 * outbound mail within the next tick — no manual intervention required.
 *
 * Volume guard (`DELIVERABILITY_MIN_VOLUME_FOR_PAUSE`) prevents pausing
 * a freshly-launched project on a 1-of-1 false positive.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProjectStatus, SuppressionStatus } from '@prisma/client';
import type { Env } from '@ai-revenue-manager/shared';
import { DateTime } from 'luxon';
import { PrismaService } from '../../../database/prisma.service.js';

@Injectable()
export class DeliverabilityThresholdService {
  private readonly logger = new Logger(DeliverabilityThresholdService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env>,
  ) {}

  /**
   * Recompute the project's bounce / spam rate over the configured rolling
   * window. If either rate is over its threshold AND the project is still
   * `active`, flip the status. Idempotent on already-paused projects.
   */
  async maybeAutoPause(projectId: string, signal: SuppressionStatus): Promise<void> {
    if (signal !== SuppressionStatus.hard_bounce && signal !== SuppressionStatus.complaint) {
      return;
    }

    const windowHours = this.config.get<number>('DELIVERABILITY_WINDOW_HOURS', 24);
    const minVolume = this.config.get<number>('DELIVERABILITY_MIN_VOLUME_FOR_PAUSE', 20);
    const bounceThreshold = this.config.get<number>('BOUNCE_RATE_PAUSE_THRESHOLD', 0.05);
    const spamThreshold = this.config.get<number>('SPAM_RATE_PAUSE_THRESHOLD', 0.001);

    const since = DateTime.utc().minus({ hours: windowHours }).toJSDate();

    const [project, sentCount, bounceCount, complaintCount] = await Promise.all([
      this.prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, status: true },
      }),
      this.prisma.emailSendLog.count({
        where: { projectId, sentAt: { gte: since } },
      }),
      this.prisma.suppression.count({
        where: {
          projectId,
          status: SuppressionStatus.hard_bounce,
          createdAt: { gte: since },
        },
      }),
      this.prisma.suppression.count({
        where: {
          projectId,
          status: SuppressionStatus.complaint,
          createdAt: { gte: since },
        },
      }),
    ]);

    if (!project || project.status !== ProjectStatus.active) {
      // Already paused (manual or bounce/spam from a previous tick) — nothing to do.
      return;
    }

    if (sentCount < minVolume) {
      this.logger.debug(
        { projectId, sentCount, minVolume },
        'deliverability auto-pause: below min volume — skipping rate check',
      );
      return;
    }

    const bounceRate = bounceCount / sentCount;
    const spamRate = complaintCount / sentCount;

    let nextStatus: typeof ProjectStatus.paused_bounce | typeof ProjectStatus.paused_spam | null =
      null;
    if (spamRate > spamThreshold) {
      nextStatus = ProjectStatus.paused_spam;
    } else if (bounceRate > bounceThreshold) {
      nextStatus = ProjectStatus.paused_bounce;
    }

    if (nextStatus === null) return;

    await this.prisma.project.update({
      where: { id: projectId },
      data: { status: nextStatus },
    });

    this.logger.warn(
      {
        projectId,
        status: nextStatus,
        sentCount,
        bounceCount,
        complaintCount,
        bounceRate,
        spamRate,
        bounceThreshold,
        spamThreshold,
        windowHours,
      },
      'deliverability auto-pause: project status flipped',
    );
  }
}
