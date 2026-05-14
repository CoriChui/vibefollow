/**
 * af_get_metrics tool
 *
 * Aggregates email/draft/reply metrics for the project over a date range.
 * Destructive: false | ConfirmationRequired: false | Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import { DateTime } from 'luxon';
import type { ChatToolServices } from '../chat.types.js';

export const afGetMetricsTool = defineTool({
  name: 'af_get_metrics',
  description:
    'LEGACY aggregate metrics over a date range. Prefer af_query_metric (flexible) for new code. ' +
    'DO NOT use this for live-state questions like "how many pending drafts right now" — that is what ' +
    'af_list_drafts is for. ONLY use af_get_metrics when the founder explicitly names a date range. ' +
    'Provide ISO date strings (YYYY-MM-DD) for from and to.',
  destructive: false,
  confirmationRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({
    from: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD')
      .describe('Start date (inclusive), ISO format'),
    to: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD')
      .describe('End date (inclusive), ISO format'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { from, to } = args;

    const fromDt = DateTime.fromISO(from, { zone: 'UTC' }).startOf('day');
    const toDt = DateTime.fromISO(to, { zone: 'UTC' }).endOf('day');

    const fromDate = fromDt.toJSDate();
    const toDate = toDt.toJSDate();

    const [emailCounts, draftCount, replyCount, lifecycleDistribution] = await Promise.all([
      // Email send log counts grouped by status
      services.prisma.emailSendLog.groupBy({
        by: ['status'],
        where: {
          projectId: ctx.projectId,
          sentAt: { gte: fromDate, lte: toDate },
        },
        _count: { _all: true },
      }),
      // Drafts created in range
      services.prisma.draft.count({
        where: {
          projectId: ctx.projectId,
          createdAt: { gte: fromDate, lte: toDate },
        },
      }),
      // Replies received in range
      services.prisma.reply.count({
        where: {
          projectId: ctx.projectId,
          receivedAt: { gte: fromDate, lte: toDate },
        },
      }),
      // Lifecycle stage distribution (current snapshot, not date-filtered)
      services.prisma.trackedUser.groupBy({
        by: ['lifecycleStage'],
        where: { projectId: ctx.projectId },
        _count: { _all: true },
      }),
    ]);

    // Aggregate email counts by status
    const statusMap: Record<string, number> = {};
    for (const row of emailCounts) {
      statusMap[row.status] = row._count._all;
    }

    const lifecycleDist: Record<string, number> = {};
    for (const row of lifecycleDistribution) {
      lifecycleDist[row.lifecycleStage] = row._count._all;
    }

    // Count past-due users (drafts past deadline in pending state)
    const pastDueUsers = await services.prisma.draft.count({
      where: {
        projectId: ctx.projectId,
        status: 'pending',
        deadlineAt: { lt: new Date() },
      },
    });

    return {
      dateRange: { from, to },
      delivered: statusMap['delivered'] ?? 0,
      bounced: statusMap['bounced'] ?? 0,
      opened: statusMap['opened'] ?? 0,
      replied: replyCount,
      draftsCreated: draftCount,
      pastDueUsers,
      lifecycleDistribution: lifecycleDist,
    };
  },
});
