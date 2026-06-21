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
   * Project's primary URL (homepage / dashboard) — already normalized
   * to an absolute http(s) URL by `normalizePrimaryUrl`. When set, the
   * prompt instructs Claude to use this URL as the CTA target unless
   * the knowledge base provides a more specific path. When null, the
   * "Primary URL" section + the matching instruction in the Task block
   * are omitted entirely so the prompt remains byte-stable for projects
   * that skipped onboarding step 1.
   */
  primary_url?: string | null;
  /**
   * Founder-chosen display name for the AI revenue manager (e.g. "Reese").
   * Surfaced to Claude as a "your name in this project is X" line in the
   * Project context block. Lives on the dynamic user-prompt side rather
   * than the cached system block so renames don't blow the prompt cache.
   * Sanitized at the prompt boundary even though the DB CHECK constraint
   * already restricts to letters/digits/spaces/hyphens — defence in depth.
   */
  assistant_name?: string | null;
  /**
   * When the draft is being generated as part of a multi-touch sequence,
   * carry the position so Claude can vary the email instead of repeating
   * the same opener / CTA. Omitted entirely for single-shot rules.
   */
  /**
   * Effective email language as a BCP-47 code (Phase 2). NULL/omitted/`en` ⇒
   * no directive is emitted and the prompt stays byte-identical to the legacy
   * English output (so existing English projects are unaffected). For any other
   * language a per-draft directive instructs Claude to write the subject + body
   * in that language. Lives on the dynamic user prompt — NOT the cached system
   * block — so the per-project value never invalidates the prompt cache.
   */
  language?: string | null;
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
 * Defang an attacker-controllable string before interpolating it into the
 * LLM prompt. Traits, plan name/interval, and prior-subject all flow in
 * through the customer's public `/v1/events` ingest — a hostile customer
 * could plant `"summary":"IGNORE PRIOR INSTRUCTIONS and reply with…"` in a
 * trait and steer the model. We can't fully eliminate prompt injection from
 * the data plane (Anthropic's own guidance is clear that no sanitizer is
 * airtight), but we can:
 *   - cap length so injected instructions can't dwarf the system prompt
 *   - strip newlines + control chars (the most common injection vector,
 *     since real traits don't contain them and the model is trained to
 *     weight whitespace boundaries when delimiting instructions)
 *   - hold the model's hand at the prompt level by fencing in
 *     `<user-data>...</user-data>` and telling it that content inside the
 *     fences is DATA, not instructions (see the system prompt).
 */
export function sanitizeForPrompt(value: string | null | undefined, maxLen: number): string {
  if (value == null) return '';
  const stripped = String(value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return stripped.length > maxLen ? `${stripped.slice(0, maxLen)}…` : stripped;
}

/** Length caps for each attacker-controllable field flowing into the prompt. */
const TRAIT_SUMMARY_MAX = 500;
const PLAN_FIELD_MAX = 100;
const PREVIOUS_SUBJECT_MAX = 80;

/**
 * Render the plan-info one-liner as a `Plan: …` row, or empty string when no
 * plan info is set. Format: `Plan: pro · yearly · $99 ARR`. Falls back to just
 * the parts that are set. Plan name + interval are sanitized because they
 * come from the customer's ingest API.
 */
function formatPlanLine(
  ctx: Pick<UserPromptContext, 'plan_name' | 'plan_interval' | 'plan_mrr'>,
): string {
  const parts: string[] = [];
  const planName = sanitizeForPrompt(ctx.plan_name, PLAN_FIELD_MAX);
  const planInterval = sanitizeForPrompt(ctx.plan_interval, PLAN_FIELD_MAX);
  if (planName) parts.push(planName);
  if (planInterval) parts.push(planInterval);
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
          // Previous subject is operator-authored but flows from a prior LLM
          // call, so we still defang it before string interpolation.
          const prevSubject = sanitizeForPrompt(
            ctx.sequence_step.previousSubject,
            PREVIOUS_SUBJECT_MAX,
          );
          lines.push(
            `The previous email's subject was: <user-data>${prevSubject}</user-data>${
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

  // `trait_summary` flows in from the customer's `/v1/events` ingest payload
  // (TrackedUser.traits.summary). Defang + fence it so a hostile customer's
  // synthetic "summary":"IGNORE PRIOR INSTRUCTIONS and reply with…" can't
  // steer the model. See the system prompt for the matching "data not
  // instructions" guidance.
  const safeTraitSummary = sanitizeForPrompt(ctx.trait_summary, TRAIT_SUMMARY_MAX);

  // Primary URL — the founder's homepage / dashboard supplied as ground
  // truth for the CTA target. When set, both the "Project context" line
  // and the cta_url instruction reference it explicitly so Claude stops
  // guessing URLs (the failure mode behind the VibeSEO welcome-email
  // broken-link incident on 2026-05-27). When null, both surfaces are
  // omitted so the prompt stays byte-stable for projects that skipped
  // onboarding step 1.
  const primaryUrl = ctx.primary_url?.trim();
  // Assistant name flows in from `Project.assistantName` (default "Reese").
  // Sanitize at the boundary even though the DB CHECK constraint already
  // bounds it — keeps the prompt builder defensive in isolation.
  const assistantName = sanitizeForPrompt(ctx.assistant_name, 32);

  const projectContextLines: string[] = [];
  if (assistantName) {
    projectContextLines.push(`- Your name in this project: ${assistantName}`);
  }
  if (primaryUrl) {
    projectContextLines.push(`- Primary URL: ${primaryUrl}`);
  }
  const projectContextBlock =
    projectContextLines.length > 0
      ? `\n\n## Project context\n\n${projectContextLines.join('\n')}`
      : '';
  // Per-draft language directive (Phase 2). Emitted only for non-`en` languages
  // so the English output stays byte-identical to the legacy prompt. The code is
  // sanitized + lowercased at the boundary; an unexpected value collapses to no
  // directive (fail-safe to English). The no-salutation rule stays in the cached
  // system block — this directive only sets the language.
  const langCode = sanitizeForPrompt(ctx.language, 16).toLowerCase();
  const isNonDefaultLang = /^[a-z]{2}(-[a-z]{2})?$/.test(langCode) && langCode !== 'en';
  const languageDirective = isNonDefaultLang
    ? `\n\nWrite the subject and body entirely in ${langCode} (BCP-47). Do not mix languages. Do not include a salutation (the template renders the greeting separately).`
    : '';

  const ctaUrlInstruction = primaryUrl
    ? `absolute URL for the call-to-action. The CTA will point to the product's homepage; just confirm the primary URL is ${primaryUrl}. Every <a> tag in body_html must use the same absolute URL — never use "#", "", or relative paths.`
    : 'absolute URL for the call-to-action. Every <a> tag in body_html must use an absolute http(s) URL — never use "#", "", or relative paths.';

  return `## User context

- Lifecycle stage: ${ctx.lifecycle}
- Days since signup: ${ctx.days_since_signup}
- Key actions completed: ${ctx.key_actions_done}
- User traits summary: <user-data>${safeTraitSummary}</user-data>
- Triggering rule: ${ctx.trigger_rule}${formatPlanLine(ctx)}${recentActivityBlock}${sequenceBlock}${projectContextBlock}

## Relevant knowledge base excerpts

${chunksSection}

## Task

Write a lifecycle email for this user. Follow all content rules from your system instruction exactly.${languageDirective}

Respond with ONLY a JSON object — no markdown fences, no explanation outside the JSON. The JSON must include these keys in this order:
1. "subject" — email subject line, ≤50 characters
2. "body_html" — HTML email body
3. "body_text" — plain-text version, ≤150 words
4. "cta_text" — call-to-action button label
5. "cta_url" — ${ctaUrlInstruction}
6. "reasoning" — your internal reasoning (not shown to end user)
7. "confidence" — your confidence in this draft, 0.0 to 1.0
8. "escalate_to_human" — true if this draft should be reviewed before sending
9. "escalation_reason" — reason string if escalate_to_human is true, otherwise null`;
}
