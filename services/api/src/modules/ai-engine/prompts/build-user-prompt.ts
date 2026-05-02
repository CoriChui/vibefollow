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

  return `## User context

- Lifecycle stage: ${ctx.lifecycle}
- Days since signup: ${ctx.days_since_signup}
- Key actions completed: ${ctx.key_actions_done}
- User traits summary: ${ctx.trait_summary}
- Triggering rule: ${ctx.trigger_rule}${recentActivityBlock}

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
