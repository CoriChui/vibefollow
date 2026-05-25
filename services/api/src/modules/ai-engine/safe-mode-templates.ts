/**
 * Safe-mode templates — hardcoded fallback emails that make zero
 * product-specific claims. Used by `DraftOrchestrator` when:
 *
 *   1. The LLM-generated draft would have escalated with
 *      reason=topic_not_in_kb, AND
 *   2. The trigger rule is one of the "safe" rules listed below —
 *      rules whose semantics don't depend on product knowledge.
 *
 * The promise: every safe-mode email contains only the founder's name,
 * the product name, the recipient's first name, and (where relevant)
 * a single dunning fact like "your payment didn't go through." No
 * hallucinated feature claims; no fabricated value props; no
 * statistically-generated tone. Just a human-feeling note.
 *
 * The trade-off vs the LLM path: safe-mode emails are less
 * personalized and won't move conversion meaningfully. They exist so
 * the system always has _something_ to send rather than letting the
 * entire cohort sit in escalated forever while the founder is
 * uploading docs to the KB.
 */

import type { LlmDraftOutput } from '@ai-revenue-manager/shared';

/**
 * Rules permitted to fall back to safe-mode. These all have
 * "minimal-context" semantics — a welcome doesn't need to discuss
 * features; a payment_failed reminder doesn't need product specifics
 * to nudge a billing fix. Anything not in this set keeps escalating
 * (we'd rather hold than ship a hallucinated feature-claim email).
 */
const SAFE_MODE_RULES: ReadonlySet<string> = new Set([
  'welcome',
  'onboarding_stall',
  'payment_failed',
]);

export function isSafeModeRule(triggerRule: string): boolean {
  return SAFE_MODE_RULES.has(triggerRule);
}

export interface SafeModeContext {
  /** Recipient's first name. Falls back to "there" when missing. */
  firstName?: string | null;
  /** Founder display name. Falls back to the email's local-part. */
  founderName: string;
  /** Founder email (used for sign-off when name is missing). */
  founderEmail: string;
  /** Project / product name shown to the recipient. */
  productName: string;
}

export interface SafeModeTemplate {
  subject: string;
  body_text: string;
  body_html: string;
}

/**
 * Build a safe-mode template for the given rule. The output mirrors
 * the shape of `LlmDraftOutput` so the orchestrator can swap it into
 * the parsed-draft variable with minimal branching.
 */
export function buildSafeModeTemplate(triggerRule: string, ctx: SafeModeContext): SafeModeTemplate {
  const greetingName = ctx.firstName?.trim() || 'there';
  const founderDisplay = ctx.founderName.trim() || ctx.founderEmail.split('@')[0];

  switch (triggerRule) {
    case 'welcome':
      return welcomeTemplate(greetingName, founderDisplay, ctx.productName);
    case 'onboarding_stall':
      return onboardingStallTemplate(greetingName, founderDisplay, ctx.productName);
    case 'payment_failed':
      return paymentFailedTemplate(greetingName, founderDisplay, ctx.productName);
    default:
      // Defensive: caller should have checked isSafeModeRule first.
      // Fall back to the welcome shape so we never throw mid-orchestration.
      return welcomeTemplate(greetingName, founderDisplay, ctx.productName);
  }
}

/**
 * Convenience: produce a fully-formed `LlmDraftOutput` that the
 * orchestrator can substitute for the model's output. confidence is
 * 1.0 because the template is deterministic, and we mark
 * escalate_to_human=false so the pending-status path runs.
 */
export function buildSafeModeDraft(triggerRule: string, ctx: SafeModeContext): LlmDraftOutput {
  const tpl = buildSafeModeTemplate(triggerRule, ctx);
  return {
    subject: tpl.subject,
    body_text: tpl.body_text,
    body_html: tpl.body_html,
    // Safe-mode emails don't carry a CTA. Empty strings rather than
    // null because LlmDraftOutput's schema uses `z.string()` for these
    // fields; the renderer drops the CTA button when the text is
    // empty. The founder can edit the draft later to add one once
    // their KB is rich enough for grounded LLM generation to take
    // over.
    cta_text: '',
    cta_url: '',
    reasoning:
      'Safe-mode fallback: knowledge base was too thin for LLM grounding, so we used a non-claim template that only references founder name, product name, and the rule semantics.',
    confidence: 1.0,
    escalate_to_human: false,
    escalation_reason: null,
  };
}

// ─── Per-rule templates ─────────────────────────────────────────────

function welcomeTemplate(firstName: string, founder: string, product: string): SafeModeTemplate {
  const subject = `Welcome to ${product}`;
  const text = [
    `Hi ${firstName},`,
    '',
    `I'm ${founder} — I wanted to personally say welcome to ${product}.`,
    '',
    `If anything's confusing as you get started, just reply to this email. I read every message.`,
    '',
    `— ${founder}`,
  ].join('\n');
  const html = textToParagraphs(text);
  return { subject, body_text: text, body_html: html };
}

function onboardingStallTemplate(
  firstName: string,
  founder: string,
  product: string,
): SafeModeTemplate {
  const subject = `Need a hand getting started with ${product}?`;
  const text = [
    `Hi ${firstName},`,
    '',
    `Noticed you signed up for ${product} a few days back but haven't had a chance to set things up yet — totally normal, life is busy.`,
    '',
    `If you hit a snag or want me to walk you through anything, just reply. Happy to help.`,
    '',
    `— ${founder}`,
  ].join('\n');
  return { subject, body_text: text, body_html: textToParagraphs(text) };
}

function paymentFailedTemplate(
  firstName: string,
  founder: string,
  product: string,
): SafeModeTemplate {
  const subject = `Your ${product} payment didn't go through`;
  const text = [
    `Hi ${firstName},`,
    '',
    `Quick heads-up — your most recent ${product} payment didn't go through. Usually it's an expired card or a temporary hold from the bank.`,
    '',
    `Updating the card on file should fix it. If you want a hand, just reply.`,
    '',
    `— ${founder}`,
  ].join('\n');
  return { subject, body_text: text, body_html: textToParagraphs(text) };
}

/**
 * Minimal text → HTML conversion: empty-line-separated blocks become
 * <p> elements. No styling, no inline links — the template body is
 * plain prose by design.
 */
function textToParagraphs(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
