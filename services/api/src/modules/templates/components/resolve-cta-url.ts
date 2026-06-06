/**
 * Resolve a usable absolute CTA URL for a template composition.
 *
 * Claude's `emit_component_slots` tool returns `ctaUrl` as a free string, and
 * the hardcoded `fallbackSlots()` historically used `"#"` — both ship a dead
 * same-page anchor to the inbox (the VibeSEO incident, 2026-05-20). This is the
 * templates-module counterpart of `ai-engine/sanitize-body-html-links.ts`,
 * which only guards the draft-generator path.
 *
 * Resolution order — the candidate first, then each fallback in turn:
 *   1. the model-supplied candidate, if it normalizes to a valid http(s) URL;
 *   2. each fallback (e.g. founder homepage, then brand-profile crawl source);
 *   3. `null` — none is usable. The CTA component is structurally required, so
 *      the caller MUST treat `null` as a hard error rather than ship `href="#"`.
 */
import { normalizePrimaryUrl } from '../../ai-engine/normalize-primary-url.js';

export function resolveCtaUrl(
  candidate: string | null | undefined,
  ...fallbacks: (string | null | undefined)[]
): string | null {
  for (const value of [candidate, ...fallbacks]) {
    const normalized = normalizePrimaryUrl(value);
    if (normalized) return normalized;
  }
  return null;
}
