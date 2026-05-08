/**
 * BenchmarksService — computes deliverability + engagement + conversion
 * metrics for a project across a configurable time range.
 *
 * All metrics are computed from existing tables — no new state required:
 *  - `email_send_logs` for sent / delivered / opened / clicked / bounced / complained
 *  - `replies` for inbound reply count
 *  - `events` joined to `key_actions.is_conversion = true` for conversions
 *
 * Conversion rate is **per-user with a 7-day attribution window**: of the
 * unique recipients who got a delivered email in the range, what fraction
 * fired a conversion-flagged key-action within 7 days of the delivery.
 * This matches typical lifecycle-conversion framing and avoids double-
 * counting users who get multiple emails in the same window.
 */

import { Injectable, Logger } from '@nestjs/common';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';

export type BenchmarkRange = 'mtd' | '7d' | '30d' | '90d';

export interface BenchmarksResult {
  range: BenchmarkRange;
  /** ISO range bounds, inclusive of `from`, exclusive of `to`. */
  from: string;
  to: string;
  /** Raw counts. */
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  complained: number;
  replied: number;
  uniqueRecipients: number;
  conversions: number;
  /** Rates as 0–1 floats; null when the denominator is too small to be meaningful. */
  deliverabilityRate: number | null;
  bounceRate: number | null;
  complaintRate: number | null;
  openRate: number | null;
  clickRate: number | null;
  replyRate: number | null;
  conversionRate: number | null;
}

/** Below this volume, individual events swing rates wildly. Hide rates. */
const MIN_SAMPLES_FOR_RATES = 20;
/** Conversion attribution window: a key-action within N days of delivery counts. */
const CONVERSION_ATTRIBUTION_DAYS = 7;

@Injectable()
export class BenchmarksService {
  private readonly logger = new Logger(BenchmarksService.name);

  constructor(private readonly prisma: PrismaService) {}

  async forProject(projectId: string, range: BenchmarkRange): Promise<BenchmarksResult> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { timezone: true },
    });

    const { from, to } = this.resolveRange(range, project.timezone);

    // Single-pass aggregation by status. `groupBy` with a `_count` is the
    // most concise Prisma query for this; an alternative is six parallel
    // counts but that's six round-trips for one logical question.
    const statusGroups = await this.prisma.emailSendLog.groupBy({
      by: ['status'],
      where: { projectId, sentAt: { gte: from, lt: to } },
      _count: true,
    });

    const counts = {
      sent: 0,
      delivered: 0,
      opened: 0,
      clicked: 0,
      bounced: 0,
      complained: 0,
    };
    for (const g of statusGroups) {
      counts[g.status] = g._count ?? 0;
    }
    // `sent` in our enum is "left the door" — not a terminal status. The
    // total volume that matters for ratios is the SUM of all statuses.
    const totalLogs =
      counts.sent +
      counts.delivered +
      counts.opened +
      counts.clicked +
      counts.bounced +
      counts.complained;

    const [replied, uniqueRecipientsResult] = await Promise.all([
      this.prisma.reply.count({
        where: { projectId, receivedAt: { gte: from, lt: to } },
      }),
      // Distinct recipient count for conversion-rate denominator. We use the
      // tracked-user id rather than the to-email so re-emailed addresses
      // (after a typo fix etc.) collapse to one user.
      this.prisma.emailSendLog.findMany({
        where: { projectId, sentAt: { gte: from, lt: to } },
        select: { trackedUserId: true, sentAt: true },
        distinct: ['trackedUserId'],
      }),
    ]);

    const uniqueRecipients = uniqueRecipientsResult.length;

    const conversions = await this.computeConversions(
      projectId,
      uniqueRecipientsResult.map((r) => ({ trackedUserId: r.trackedUserId, sentAt: r.sentAt })),
    );

    return {
      range,
      from: from.toISOString(),
      to: to.toISOString(),
      sent: counts.sent,
      delivered: counts.delivered,
      opened: counts.opened,
      clicked: counts.clicked,
      bounced: counts.bounced,
      complained: counts.complained,
      replied,
      uniqueRecipients,
      conversions,
      deliverabilityRate: rateOrNull(counts.delivered + counts.opened + counts.clicked, totalLogs),
      bounceRate: rateOrNull(counts.bounced, totalLogs),
      complaintRate: rateOrNull(counts.complained, totalLogs),
      // Open + click denominators use deliverable volume — emails that
      // bounced never had a chance to be opened.
      openRate: rateOrNull(
        counts.opened + counts.clicked,
        counts.delivered + counts.opened + counts.clicked,
      ),
      clickRate: rateOrNull(counts.clicked, counts.delivered + counts.opened + counts.clicked),
      replyRate: rateOrNull(replied, uniqueRecipients),
      conversionRate: rateOrNull(conversions, uniqueRecipients),
    };
  }

  /**
   * Counts unique tracked users who fired a conversion-flagged key-action
   * within the attribution window after their first delivery in the range.
   */
  private async computeConversions(
    projectId: string,
    recipients: Array<{ trackedUserId: string; sentAt: Date }>,
  ): Promise<number> {
    if (recipients.length === 0) return 0;

    const conversionKeyActions = await this.prisma.keyAction.findMany({
      where: { projectId, isConversion: true },
      select: { name: true },
    });
    if (conversionKeyActions.length === 0) return 0;
    const conversionNames = conversionKeyActions.map((k) => k.name);

    // Per-user attribution: for each unique recipient, did ANY conversion
    // event for them occur within `CONVERSION_ATTRIBUTION_DAYS` of their
    // earliest delivery in the range? We compute the earliest sentAt per
    // user, then run a single grouped event query, then intersect.
    const earliestByUser = new Map<string, Date>();
    for (const r of recipients) {
      const prev = earliestByUser.get(r.trackedUserId);
      if (!prev || r.sentAt < prev) earliestByUser.set(r.trackedUserId, r.sentAt);
    }

    const userIds = Array.from(earliestByUser.keys());
    const events = await this.prisma.event.findMany({
      where: {
        projectId,
        trackedUserId: { in: userIds },
        name: { in: conversionNames },
      },
      select: { trackedUserId: true, occurredAt: true },
    });

    const converted = new Set<string>();
    for (const e of events) {
      const earliest = earliestByUser.get(e.trackedUserId);
      if (!earliest) continue;
      const window = DateTime.fromJSDate(earliest)
        .plus({ days: CONVERSION_ATTRIBUTION_DAYS })
        .toJSDate();
      if (e.occurredAt >= earliest && e.occurredAt < window) {
        converted.add(e.trackedUserId);
      }
    }
    return converted.size;
  }

  private resolveRange(range: BenchmarkRange, tz: string): { from: Date; to: Date } {
    const now = DateTime.utc();
    const to = now.toJSDate();
    if (range === 'mtd') {
      const localNow = now.setZone(tz);
      return { from: localNow.startOf('month').toUTC().toJSDate(), to };
    }
    const days = range === '7d' ? 7 : range === '30d' ? 30 : 90;
    return { from: now.minus({ days }).toJSDate(), to };
  }
}

function rateOrNull(numerator: number, denominator: number): number | null {
  if (denominator < MIN_SAMPLES_FOR_RATES) return null;
  return numerator / denominator;
}
