import { z } from 'zod';

export const ReplyIntentSchema = z.enum([
  'interested',
  'objection',
  'question',
  'meeting_request',
  'unsubscribe_intent',
  'support_issue',
  'out_of_office',
  'other',
]);

export type ReplyIntent = z.infer<typeof ReplyIntentSchema>;

export const ExtractedDataSchema = z
  .object({
    meetingProposals: z.array(z.string()).optional(),
    requestedFeatures: z.array(z.string()).optional(),
    blockers: z.array(z.string()).optional(),
    competitorMentions: z.array(z.string()).optional(),
  })
  .optional();

export type ExtractedData = z.infer<typeof ExtractedDataSchema>;

export const ReplyCopilotOutputSchema = z.object({
  tone: z.enum(['positive', 'neutral', 'negative']),
  intent: ReplyIntentSchema,
  reasoning: z.string().min(1),
  extractedData: ExtractedDataSchema,
  draftBody: z.string().nullable(),
});

export type ReplyCopilotOutput = z.infer<typeof ReplyCopilotOutputSchema>;
