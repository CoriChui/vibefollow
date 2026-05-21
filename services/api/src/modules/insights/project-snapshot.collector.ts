/**
 * ProjectSnapshotCollector — grounded payload that gets handed to
 * Claude for AI-narrated insight generation.
 *
 * The narration model must only make claims that are present in this
 * payload — the system prompt enforces that, and the JSON-schema
 * tool-use response keeps the output structured. Everything here is
 * read from Postgres in a single Promise.all batch so the snapshot
 * is internally consistent.
 *
 * Designed to be small enough that the LLM call fits comfortably in
 * 8k input tokens (well under the model's context window) — counts
 * and rollups rather than raw rows.
 */

import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';

export interface ProjectSnapshot {
  /** ISO timestamp the snapshot was taken. */
  capturedAt: string;
  project: {
    id: string;
    name: string;
    timezone: string;
    status: string;
    /** ISO; null if no event has ever landed. */
    firstEventReceivedAt: string | null;
    domainVerified: boolean;
    autopilotEnabled: boolean;
  };
  drafts: {
    totalPending: number;
    totalSentLast24h: number;
    totalSentLast7d: number;
    /** drafts the orchestrator can't deliver (provider keeps rejecting). */
    bouncingCount: number;
  };
  replies: {
    receivedLast24h: number;
    receivedLast7d: number;
    /** {positive, negative, neutral} counts over last 7d. */
    tone7d: { positive: number; negative: number; neutral: number };
  };
  senderQuality: {
    bounceRate: number;
    complaintRate: number;
    bouncedCount: number;
    complainedCount: number;
    emailsSent: number;
  } | null;
  audiences: Array<{
    id: string;
    name: string;
    count: number | null;
  }>;
  triggerRules: {
    enabled: number;
    /** Enabled rules that haven't matched anyone in 7d. */
    silent: number;
  };
  trackedUsers: {
    total: number;
    activeLast24h: number;
    activeLast7d: number;
  };
  /** Notable first-time milestones the founder has crossed (or not). */
  milestones: {
    firstDraftGenerated: boolean;
    firstEmailSent: boolean;
    firstReplyReceived: boolean;
    firstPositiveReply: boolean;
  };
}

@Injectable()
export class ProjectSnapshotCollector {
  constructor(private readonly prisma: PrismaService) {}

  async collect(projectId: string): Promise<ProjectSnapshot> {
    const now = DateTime.utc();
    const past24h = now.minus({ hours: 24 }).toJSDate();
    const past7d = now.minus({ days: 7 }).toJSDate();

    const [
      project,
      domain,
      setting,
      monthlyUsage,
      pendingDraftsCount,
      sentDrafts24h,
      sentDrafts7d,
      bouncingDrafts,
      firstSentDraft,
      firstDraft,
      replies24h,
      replies7d,
      repliesPositive7d,
      repliesNegative7d,
      repliesNeutral7d,
      firstReply,
      firstPositiveReply,
      audiences,
      enabledRules,
      silentRules,
      trackedUsersTotal,
      trackedUsersActive24h,
      trackedUsersActive7d,
    ] = await Promise.all([
      this.prisma.project.findUnique({
        where: { id: projectId },
        select: {
          id: true,
          name: true,
          timezone: true,
          status: true,
          firstEventReceivedAt: true,
        },
      }),
      this.prisma.domain.findUnique({
        where: { projectId },
        select: { dkimVerified: true },
      }),
      this.prisma.setting.findUnique({
        where: { projectId },
        select: { autoSendEnabled: true },
      }),
      this.fetchMonthlyUsage(projectId),
      this.prisma.draft.count({
        where: { projectId, status: 'pending' },
      }),
      this.prisma.draft.count({
        where: { projectId, sentAt: { gte: past24h } },
      }),
      this.prisma.draft.count({
        where: { projectId, sentAt: { gte: past7d } },
      }),
      this.prisma.draft.count({
        where: {
          projectId,
          status: { in: ['pending', 'approved', 'edited', 'postponed'] },
          lastSendFailureCode: { not: null },
        },
      }),
      this.prisma.draft.findFirst({
        where: { projectId, sentAt: { not: null } },
        select: { id: true },
      }),
      this.prisma.draft.findFirst({
        where: { projectId },
        select: { id: true },
      }),
      this.prisma.reply.count({
        where: { projectId, receivedAt: { gte: past24h } },
      }),
      this.prisma.reply.count({
        where: { projectId, receivedAt: { gte: past7d } },
      }),
      this.prisma.reply.count({
        where: { projectId, receivedAt: { gte: past7d }, tone: 'positive' },
      }),
      this.prisma.reply.count({
        where: { projectId, receivedAt: { gte: past7d }, tone: 'negative' },
      }),
      this.prisma.reply.count({
        where: { projectId, receivedAt: { gte: past7d }, tone: 'neutral' },
      }),
      this.prisma.reply.findFirst({
        where: { projectId },
        select: { id: true },
      }),
      this.prisma.reply.findFirst({
        where: { projectId, tone: 'positive' },
        select: { id: true },
      }),
      this.prisma.audience.findMany({
        where: { projectId },
        select: { id: true, name: true, cachedCount: true },
        orderBy: { cachedCount: 'desc' },
        take: 8,
      }),
      this.prisma.triggerRuleConfig.count({
        where: { projectId, enabled: true },
      }),
      this.prisma.triggerRuleConfig.count({
        where: {
          projectId,
          enabled: true,
          OR: [{ lastDryRunAt: { gte: past7d }, lastDryRunCount: 0 }, { lastDryRunAt: null }],
        },
      }),
      this.prisma.trackedUser.count({ where: { projectId } }),
      this.prisma.trackedUser.count({
        where: { projectId, lastEventAt: { gte: past24h } },
      }),
      this.prisma.trackedUser.count({
        where: { projectId, lastEventAt: { gte: past7d } },
      }),
    ]);

    if (!project) {
      throw new Error(`Project ${projectId} not found`);
    }

    return {
      capturedAt: now.toISO(),
      project: {
        id: project.id,
        name: project.name,
        timezone: project.timezone,
        status: project.status,
        firstEventReceivedAt: project.firstEventReceivedAt?.toISOString() ?? null,
        domainVerified: domain?.dkimVerified ?? false,
        autopilotEnabled: setting?.autoSendEnabled ?? false,
      },
      drafts: {
        totalPending: pendingDraftsCount,
        totalSentLast24h: sentDrafts24h,
        totalSentLast7d: sentDrafts7d,
        bouncingCount: bouncingDrafts,
      },
      replies: {
        receivedLast24h: replies24h,
        receivedLast7d: replies7d,
        tone7d: {
          positive: repliesPositive7d,
          negative: repliesNegative7d,
          neutral: repliesNeutral7d,
        },
      },
      senderQuality: monthlyUsage,
      audiences: audiences.map((a) => ({
        id: a.id,
        name: a.name,
        count: a.cachedCount,
      })),
      triggerRules: {
        enabled: enabledRules,
        silent: silentRules,
      },
      trackedUsers: {
        total: trackedUsersTotal,
        activeLast24h: trackedUsersActive24h,
        activeLast7d: trackedUsersActive7d,
      },
      milestones: {
        firstDraftGenerated: firstDraft !== null,
        firstEmailSent: firstSentDraft !== null,
        firstReplyReceived: firstReply !== null,
        firstPositiveReply: firstPositiveReply !== null,
      },
    };
  }

  private async fetchMonthlyUsage(projectId: string): Promise<ProjectSnapshot['senderQuality']> {
    // Pull the current month-to-date rollup for emailsSent + derive
    // bounce/complaint counts live from the EmailSendLog table. The
    // MonthlyUsage row doesn't denormalise these; the analytics
    // endpoint computes them on every read and we follow the same
    // pattern here.
    const yearMonth = DateTime.utc().toFormat('yyyy-LL');
    const [row, bouncedCount, complainedCount] = await Promise.all([
      this.prisma.monthlyUsage.findUnique({
        where: { projectId_yearMonth: { projectId, yearMonth } },
        select: { emailsSent: true },
      }),
      this.prisma.emailSendLog.count({
        where: {
          projectId,
          status: 'bounced',
          sentAt: { gte: DateTime.utc().startOf('month').toJSDate() },
        },
      }),
      this.prisma.emailSendLog.count({
        where: {
          projectId,
          status: 'complained',
          sentAt: { gte: DateTime.utc().startOf('month').toJSDate() },
        },
      }),
    ]);
    if (!row) return null;
    const emailsSent = row.emailsSent ?? 0;
    return {
      emailsSent,
      bouncedCount,
      complainedCount,
      bounceRate: emailsSent > 0 ? bouncedCount / emailsSent : 0,
      complaintRate: emailsSent > 0 ? complainedCount / emailsSent : 0,
    };
  }
}
