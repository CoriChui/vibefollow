/**
 * Post-generation content validator.
 *
 * Runs AFTER Claude returns a draft and BEFORE the Draft row is persisted.
 * All checks are synchronous and pure — no I/O, no side effects.
 *
 * When a violation is detected the draft is REJECTED. The caller (orchestrator)
 * decides whether to retry, drop, or persist the draft as escalated.
 */

import { LlmDraftOutput, RagQueryResultDto } from '@ai-revenue-manager/shared';
import { bodyTextWordCount } from './word-count.js';
import { FAKE_URGENCY_TERMS } from './fake-urgency.terms.js';
import { AI_SELF_ID_TERMS } from './ai-self-id.terms.js';

export interface ContentViolation {
  code: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  violations: ContentViolation[];
}

/**
 * CTA heuristic.
 *
 * A "call to action" is anchored on the email's link targets (hrefs). A typical
 * follow-up email has exactly one href: the primary CTA button. We count
 * **distinct hrefs** in `body_html` — duplicates (e.g. the anchor text and the
 * button both linking to the same URL) collapse to one CTA. If the draft has
 * no hrefs at all, we fall back to counting CTA phrases in `body_text` only;
 * scanning both fields would double-count because `body_text` is intended to
 * be a plain-text equivalent of `body_html`.
 *
 * The previous implementation summed (a) every href occurrence, (b) every CTA
 * phrase match in body_html, AND (c) every CTA phrase match in body_text.
 * A clean single-button email like `<a href="x">Get started</a>` plus a
 * matching plain-text version showed up as 3-4 "CTA-like constructs" and got
 * rejected. The new logic counts the same email as 1.
 */
const CTA_PHRASES: readonly RegExp[] = [
  /click here/i,
  /get started/i,
  /learn more/i,
  /sign up/i,
  /start now/i,
  /try it/i,
  /book a demo/i,
  /schedule a call/i,
  /view details/i,
  /upgrade now/i,
  /\bdownload\b/i,
  /claim offer/i,
];

function countCtas(bodyText: string, bodyHtml: string): number {
  // Primary signal: distinct href targets in body_html.
  const hrefPattern = /href\s*=\s*["']([^"']+)["']/gi;
  const hrefTargets = new Set<string>();
  for (const match of bodyHtml.matchAll(hrefPattern)) {
    hrefTargets.add(match[1].trim());
  }

  if (hrefTargets.size > 0) {
    return hrefTargets.size;
  }

  // Fallback for hrefless drafts (rare for HTML email, common for plain-text).
  // Scan body_text only; body_html is empty of hrefs at this point.
  let phraseCount = 0;
  for (const phrase of CTA_PHRASES) {
    const matches = bodyText.match(new RegExp(phrase.source, `g${phrase.flags.replace('g', '')}`));
    if (matches) phraseCount += matches.length;
  }
  return phraseCount;
}

/**
 * Validate a Claude-generated draft against all content rules.
 *
 * @param parsed          - The parsed LLM output (already Zod-validated by the caller).
 * @param _retrievedChunks - RAG chunks used to ground the draft (reserved for future
 *                           hallucination-detection checks; unused in v0).
 * @param competitorList  - Case-insensitive list of competitor names/brands. Empty list
 *                          disables the competitor-mention check.
 */
export function validateDraftContent(
  parsed: LlmDraftOutput,
  _retrievedChunks: RagQueryResultDto[],
  competitorList: readonly string[],
): ValidationResult {
  const violations: ContentViolation[] = [];

  // ── 1. Subject length ────────────────────────────────────────────────────────
  if (parsed.subject.length > 50) {
    violations.push({
      code: 'subject_too_long',
      message: `Subject is ${parsed.subject.length} characters; maximum allowed is 50.`,
    });
  }

  // ── 2. Body word count ───────────────────────────────────────────────────────
  const wordCount = bodyTextWordCount(parsed.body_text);
  if (wordCount > 150) {
    violations.push({
      code: 'body_too_long',
      message: `body_text has ${wordCount} words; maximum allowed is 150.`,
    });
  }

  // ── 3. Multiple CTAs ─────────────────────────────────────────────────────────
  const ctaCount = countCtas(parsed.body_text, parsed.body_html);
  if (ctaCount > 1) {
    violations.push({
      code: 'multiple_ctas',
      message: `Draft contains ${ctaCount} CTA-like constructs; only one is allowed.`,
    });
  }

  // ── 4. Competitor mentions ───────────────────────────────────────────────────
  if (competitorList.length > 0) {
    const searchTarget = [parsed.subject, parsed.body_text, parsed.body_html]
      .join(' ')
      .toLowerCase();

    for (const competitor of competitorList) {
      if (searchTarget.includes(competitor.toLowerCase())) {
        violations.push({
          code: 'competitor_mention',
          message: `Draft mentions competitor "${competitor}".`,
        });
        break; // one violation per check is sufficient; list all competitors if needed in v1
      }
    }
  }

  // ── 5. Fake urgency ──────────────────────────────────────────────────────────
  const urgencyTarget = [parsed.subject, parsed.body_text, parsed.body_html].join(' ');
  for (const term of FAKE_URGENCY_TERMS) {
    if (term.test(urgencyTarget)) {
      violations.push({
        code: 'fake_urgency',
        message: `Draft contains fake-urgency phrase matching "${term.source}".`,
      });
      break; // report first match only; orchestrator rejects the entire draft anyway
    }
  }

  // ── 6. AI self-identification ────────────────────────────────────────────────
  const selfIdTarget = [parsed.subject, parsed.body_text, parsed.body_html].join(' ');
  for (const term of AI_SELF_ID_TERMS) {
    if (term.test(selfIdTarget)) {
      violations.push({
        code: 'ai_self_id',
        message: `Draft self-identifies as an AI with phrase matching "${term.source}".`,
      });
      break;
    }
  }

  return { ok: violations.length === 0, violations };
}
