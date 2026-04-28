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
 * A "call to action" is detected by looking for:
 *   1. Explicit href attributes — `href="..."` or `href='...'`
 *   2. Common CTA button/link phrases (case-insensitive):
 *      "click here", "get started", "learn more", "sign up", "start now",
 *      "try it", "book a demo", "schedule a call", "view details",
 *      "upgrade now", "download", "claim offer".
 *
 * We count unique matches and flag when > 1 distinct CTA-like construct is
 * found. The heuristic is intentionally conservative: a false negative (missed
 * second CTA) is preferred over a false positive (rejecting a clean draft).
 *
 * NOTE: `body_text` and `body_html` are both scanned and counts are combined.
 * CTA phrases that appear in both fields are deduplicated by position within
 * the combined scan — but since the same phrase in two fields counts once each,
 * the combined count may overcount for dual-format emails. Callers should pass
 * a `body_text` that is a plain-text equivalent of `body_html` to minimise
 * double-counting.
 */
function countCtas(bodyText: string, bodyHtml: string): number {
  const combined = `${bodyText}\n${bodyHtml}`;

  let count = 0;

  // 1. href attributes (each distinct href = one CTA)
  const hrefPattern = /href\s*=\s*["'][^"']+["']/gi;
  const hrefs = combined.match(hrefPattern) ?? [];
  count += hrefs.length;

  // 2. Explicit CTA phrases (case-insensitive; each occurrence = one CTA)
  const ctaPhrases = [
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

  for (const phrase of ctaPhrases) {
    const matches = combined.match(new RegExp(phrase.source, `g${phrase.flags.replace('g', '')}`));
    if (matches) {
      count += matches.length;
    }
  }

  return count;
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
