/**
 * Dynamic per-user context prompt builder.
 *
 * This is the NON-cached portion of the prompt.  It must NOT be added to the
 * system block cache prefix — it changes per user.
 *
 * The resulting string is passed as the `content` of the user-role message
 * in the Anthropic Messages API call.
 */

import type { LifecycleStage, TriggerRule, RagQueryResultDto } from '@ai-revenue-manager/shared';
import type { RecentEvent } from './format-recent-activity.js';
import { formatRecentActivitySection } from './format-recent-activity.js';

export interface UserPromptContext {
  lifecycle: LifecycleStage;
  trait_summary: string;
  key_actions_done: number;
  days_since_signup: number;
  trigger_rule: TriggerRule;
  rag_chunks: RagQueryResultDto[];
  /** Recent events for this user, sorted most-recent-first. Optional — omitted when empty. */
  recent_events?: RecentEvent[];
  /** Project timezone for relative timestamps. Defaults to 'UTC'. */
  project_timezone?: string;
  /** Plan denormalization — surfaced as a single line so Claude doesn't have to infer from events. */
  plan_name?: string | null;
  plan_interval?: string | null;
  /** Cents. */
  plan_mrr?: number | null;
  /**
   * When the draft is being generated as part of a multi-touch sequence,
   * carry the position so Claude can vary the email instead of repeating
   * the same opener / CTA. Omitted entirely for single-shot rules.
   */
  sequence_step?: {
    /** 1-indexed position within the sequence (e.g. step 2 of 3). */
    stepNumber: number;
    totalSteps: number;
    /**
     * Subject line of the previous step's email (if any). Lets Claude
     * deliberately differ from the previous touch.
     */
    previousSubject?: string | null;
    /**
     * Hours since the previous step was sent. Helps the model judge
     * "send this as a quick follow-up" vs "this lands days later".
     */
    hoursSincePreviousStep?: number | null;
  };
}

/**
 * Render the plan-info one-liner as a `Plan: …` row, or empty string when no
 * plan info is set. Format: `Plan: pro · yearly · $99 ARR`. Falls back to just
 * the parts that are set.
 */
function formatPlanLine(
  ctx: Pick<UserPromptContext, 'plan_name' | 'plan_interval' | 'plan_mrr'>,
): string {
  const parts: string[] = [];
  if (ctx.plan_name) parts.push(ctx.plan_name);
  if (ctx.plan_interval) parts.push(ctx.plan_interval);
  if (typeof ctx.plan_mrr === 'number' && ctx.plan_mrr > 0) {
    const dollars = (ctx.plan_mrr / 100).toFixed(0);
    parts.push(`$${dollars} MRR`);
  }
  return parts.length > 0 ? `\n- Plan: ${parts.join(' · ')}` : '';
}

/**
 * Builds the dynamic user-role prompt for Claude.
 *
 * The prompt is intentionally templated in a stable, deterministic order so that
 * the model produces consistent JSON output.  Do NOT reorder sections or add
 * runtime variance (timestamps, random IDs) to this template.
 */
export function buildAssistantUserPrompt(ctx: UserPromptContext): string {
  const chunksSection =
    ctx.rag_chunks.length > 0
      ? ctx.rag_chunks
          .map(
            (chunk, i) =>
              `[KB chunk ${i + 1} (relevance ${chunk.score.toFixed(3)})]:\n${chunk.content}`,
          )
          .join('\n\n')
      : '(no relevant knowledge base chunks found — keep the email generic and safe)';

  // Build the optional "Recent activity" section. Empty string → section omitted.
  const recentActivitySection =
    ctx.recent_events && ctx.recent_events.length > 0
      ? formatRecentActivitySection(ctx.recent_events, {
          now: new Date(),
          projectTimezone: ctx.project_timezone ?? 'UTC',
          maxTokens: 600,
        })
      : '';

  const recentActivityBlock = recentActivitySection ? `\n\n## ${recentActivitySection}` : '';

  // When this draft is step N of a sequence, tell Claude explicitly so it can
  // vary the opener / CTA / framing rather than repeating itself touch over
  // touch. Omitted for single-shot rules so the prompt stays minimal.
  const sequenceBlock = ctx.sequence_step
    ? (() => {
        const lines: string[] = [
          '',
          '## Sequence position',
          '',
          `This is email ${ctx.sequence_step.stepNumber} of ${ctx.sequence_step.totalSteps} in an ongoing follow-up sequence.`,
        ];
        if (ctx.sequence_step.previousSubject) {
          lines.push(
            `The previous email's subject was: "${ctx.sequence_step.previousSubject}"${
              typeof ctx.sequence_step.hoursSincePreviousStep === 'number'
                ? ` (sent ${ctx.sequence_step.hoursSincePreviousStep}h ago)`
                : ''
            }.`,
          );
          lines.push(
            'Do NOT repeat the same opening, framing, or CTA as the previous email — vary the angle and acknowledge time has passed.',
          );
        } else {
          lines.push('No previous email in this sequence has been sent yet.');
        }
        return `\n${lines.join('\n')}`;
      })()
    : '';

  return `## User context

- Lifecycle stage: ${ctx.lifecycle}
- Days since signup: ${ctx.days_since_signup}
- Key actions completed: ${ctx.key_actions_done}
- User traits summary: ${ctx.trait_summary}
- Triggering rule: ${ctx.trigger_rule}${formatPlanLine(ctx)}${recentActivityBlock}${sequenceBlock}

## Relevant knowledge base excerpts

${chunksSection}

## Task

Write a lifecycle email for this user. Follow all content rules from your system instruction exactly.

Respond with ONLY a JSON object — no markdown fences, no explanation outside the JSON. The JSON must include these keys in this order:
1. "subject" — email subject line, ≤50 characters
2. "body_html" — HTML email body
3. "body_text" — plain-text version, ≤150 words
4. "cta_text" — call-to-action button label
5. "cta_url" — absolute URL for the call-to-action
6. "reasoning" — your internal reasoning (not shown to end user)
7. "confidence" — your confidence in this draft, 0.0 to 1.0
8. "escalate_to_human" — true if this draft should be reviewed before sending
9. "escalation_reason" — reason string if escalate_to_human is true, otherwise null`;
}
