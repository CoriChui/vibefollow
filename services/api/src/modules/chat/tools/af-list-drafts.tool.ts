/**
 * af_list_drafts tool
 *
 * Returns aggregate draft counts by status plus a small sample of matching
 * rows for human-readable context. Read-only.
 *
 * Use cases:
 *   - "How many drafts are pending right now?"          → status: 'pending'
 *   - "Show drafts older than 2 hours."                  → ageHours: 2
 *   - "Any drafts bouncing on the welcome rule?"         → triggerRule: 'welcome' + failure filter
 *   - "What's queued for the next 24 hours?"             → status: 'pending', sample by deadline
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { Prisma } from '@prisma/client';
import type { ChatToolServices } from '../chat.types.js';

const StatusEnum = z.enum([
  'pending',
  'approved',
  'edited',
  'postponed',
  'skipped',
  'auto_sent',
  'escalated',
  'expired',
]);

export const afListDraftsTool = defineTool({
  name: 'af_list_drafts',
  description:
    'Lists drafts for the active project with optional status / age / trigger-rule filters. ' +
    'Returns aggregate counts by status, the total matching, and up to `limit` sample rows ' +
    '(default 10) ordered by deadlineAt ASC. ' +
    'Status values: pending, approved, edited, postponed, skipped, auto_sent, escalated, expired. ' +
    'When `failingOnly=true`, only drafts with a `lastSendFailureCode` (provider rejections) are returned.',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({
    status: StatusEnum.optional().describe(
      'Restrict to one draft status. Omit to count all statuses.',
    ),
    triggerRule: z
      .string()
      .optional()
      .describe(
        'Restrict to one trigger rule slug (welcome, onboarding_stall, activation_nudge, ' +
          'conversion_push, trial_expiring, at_risk_winback, payment_failed, ' +
          'churned_reactivation, renewal_reminder, plan_limit_upsell).',
      ),
    ageHours: z
      .number()
      .int()
      .min(0)
      .max(720)
      .optional()
      .describe('Only drafts created at least this many hours ago (default unbounded).'),
    failingOnly: z
      .boolean()
      .optional()
      .describe(
        'When true, restrict to drafts with a non-null lastSendFailureCode ' +
          '(typically inactive_recipient, provider_auth, provider_rejected).',
      ),
    limit: z.number().int().min(1).max(50).optional().default(10),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const prisma = services.prisma;

    const where: Prisma.DraftWhereInput = { projectId: ctx.projectId };
    if (args.status) where.status = args.status;
    if (args.triggerRule)
      where.triggerRule = args.triggerRule as Prisma.DraftWhereInput['triggerRule'];
    if (typeof args.ageHours === 'number') {
      where.createdAt = { lte: new Date(Date.now() - args.ageHours * 60 * 60 * 1000) };
    }
    if (args.failingOnly === true) where.lastSendFailureCode = { not: null };

    const [byStatusGroups, total, sample] = await Promise.all([
      prisma.draft.groupBy({
        by: ['status'],
        where,
        _count: true,
      }),
      prisma.draft.count({ where }),
      prisma.draft.findMany({
        where,
        orderBy: { deadlineAt: 'asc' },
        take: args.limit ?? 10,
        include: { trackedUser: { select: { email: true } } },
      }),
    ]);

    const byStatus: Record<string, number> = {};
    for (const g of byStatusGroups) {
      byStatus[g.status] = g._count;
    }

    return {
      total,
      byStatus,
      samples: sample.map((d) => ({
        draftId: d.id,
        status: d.status,
        triggerRule: d.triggerRule,
        recipientEmail: d.trackedUser?.email ?? null,
        subject: d.subject ?? null,
        deadlineAt: d.deadlineAt?.toISOString() ?? null,
        forceSend: d.forceSend,
        lastSendFailureCode: d.lastSendFailureCode ?? null,
        lastSendFailureAt: d.lastSendFailureAt?.toISOString() ?? null,
        createdAt: d.createdAt.toISOString(),
      })),
    };
  },
});
