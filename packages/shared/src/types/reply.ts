import { z } from 'zod';

export const ReplyState = z.enum(['received', 'analysed', 'failed']);

export type ReplyState = z.infer<typeof ReplyState>;

export const ReplyTone = z.enum(['positive', 'neutral', 'negative']);

export type ReplyTone = z.infer<typeof ReplyTone>;

export const ReplyDto = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  trackedUserId: z.string().uuid(),
  draftId: z.string().uuid().nullable(),
  providerMessageId: z.string().nullable(),
  inReplyTo: z.string().nullable(),
  references: z.string().nullable(),
  fromEmail: z.string().email(),
  subject: z.string().nullable(),
  bodyText: z.string(),
  bodyHtml: z.string().nullable(),
  headersRaw: z.record(z.unknown()),
  state: ReplyState,
  tone: ReplyTone.nullable(),
  toneReasoning: z.string().nullable(),
  analysedAt: z.string().datetime({ offset: true }).nullable(),
  receivedAt: z.string().datetime({ offset: true }),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
});

export type ReplyDto = z.infer<typeof ReplyDto>;
