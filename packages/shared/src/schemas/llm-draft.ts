import { z } from 'zod';

/** Count words in a plain-text string (splits on whitespace). */
export function bodyTextWordCount(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length === 0) return 0;
  return trimmed.split(/\s+/).length;
}

export const LlmDraftOutputSchema = z.object({
  /** Email subject line — must be 50 characters or fewer. */
  subject: z.string().max(50, 'subject must be 50 characters or fewer'),

  /** Full HTML body of the email. */
  body_html: z.string(),

  /** Plain-text body — must be 150 words or fewer. */
  body_text: z.string().refine((val) => bodyTextWordCount(val) <= 150, {
    message: 'body_text must be 150 words or fewer',
  }),

  /** Call-to-action button label. */
  cta_text: z.string(),

  /** Call-to-action target URL. */
  cta_url: z.string().url('cta_url must be a valid URL'),

  /** Model reasoning for this draft (used for audit / hallucination log). */
  reasoning: z.string(),

  /** Confidence score in [0, 1]. */
  confidence: z.number().min(0).max(1),

  /** When true the draft should be flagged for human review before sending. */
  escalate_to_human: z.boolean(),

  /** Reason for escalation — required when escalate_to_human is true, otherwise null. */
  escalation_reason: z.string().nullable(),
});

export type LlmDraftOutput = z.infer<typeof LlmDraftOutputSchema>;
