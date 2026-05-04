/**
 * PageContext DTO — Zod discriminated union describing which page the founder
 * had open when they sent a chat message.
 *
 * Discriminated on `kind`. Variants:
 *   none        — no page context
 *   queue       — draft queue, optional filter
 *   user_detail — single tracked user view
 *   reply_detail — single reply thread view
 *   analytics   — analytics dashboard
 *   settings    — settings page
 */

import { z } from 'zod';

// ─── Variant schemas ──────────────────────────────────────────────────────────

const PageContextNoneSchema = z.object({
  kind: z.literal('none'),
});

const QueueFilterSchema = z.object({
  lifecycleStage: z.string().optional(),
  sort: z.string().optional(),
});

const PageContextQueueSchema = z.object({
  kind: z.literal('queue'),
  filter: QueueFilterSchema.optional(),
});

const PageContextUserDetailSchema = z.object({
  kind: z.literal('user_detail'),
  userId: z.string().uuid(),
  lifecycle: z.string().optional(),
});

const PageContextReplyDetailSchema = z.object({
  kind: z.literal('reply_detail'),
  replyId: z.string().uuid(),
});

const PageContextAnalyticsSchema = z.object({
  kind: z.literal('analytics'),
});

const PageContextSettingsSchema = z.object({
  kind: z.literal('settings'),
});

// ─── Union ────────────────────────────────────────────────────────────────────

export const PageContextSchema = z.discriminatedUnion('kind', [
  PageContextNoneSchema,
  PageContextQueueSchema,
  PageContextUserDetailSchema,
  PageContextReplyDetailSchema,
  PageContextAnalyticsSchema,
  PageContextSettingsSchema,
]);

export type PageContextDto = z.infer<typeof PageContextSchema>;
