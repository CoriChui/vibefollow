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

  /**
   * Call-to-action target URL. Must be http / https / mailto — any other
   * protocol (javascript:, data:, file:, etc.) is rejected. This is the
   * last line of defence against an XSS-shaped LLM output flowing into
   * the cohort path's unescaped template substitution.
   */
  cta_url: z
    .string()
    .url('cta_url must be a valid URL')
    .refine(
      (u) => {
        try {
          return ['http:', 'https:', 'mailto:'].includes(new URL(u).protocol);
        } catch {
          return false;
        }
      },
      { message: 'cta_url protocol must be http, https, or mailto' },
    ),

  /** Model reasoning for this draft (used for audit / hallucination log). */
  reasoning: z.string(),

  /** Confidence score in [0, 1]. */
  confidence: z.number().min(0).max(1),

  /** When true the draft should be flagged for human review before sending. */
  escalate_to_human: z.boolean(),

  /**
   * Free-form rationale the model provides alongside `escalate_to_human=true`.
   * Capped at 500 characters because (a) the structured escalation reason on
   * the Draft row uses an enum slug, and (b) longer LLM narratives have
   * historically defeated downstream clustering and ballooned the audit log.
   * Persisted into `Draft.escalationNotes` for founder visibility; never used
   * as the cluster key or structured reason.
   */
  escalation_reason: z
    .string()
    .max(500, 'escalation_reason must be 500 characters or fewer')
    .nullable(),
});

export type LlmDraftOutput = z.infer<typeof LlmDraftOutputSchema>;
