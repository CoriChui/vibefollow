/**
 * Post-validation pass over Claude's `body_html`. Catches anchor tags whose
 * `href` is broken in a way Zod can't see (because `body_html` is a raw
 * string) and rewrites them to the validated `cta_url`.
 *
 * Why this exists: the user-prompt asks Claude for a structured `cta_url`
 * which IS Zod-validated (http/https/mailto), but `body_html` is freeform.
 * Claude routinely inlines a CTA link directly in the HTML body with
 * `href="#"` or `href=""` when it has no real URL to point at (we don't
 * currently pass the project's primary URL into the prompt — that's the
 * follow-up fix). Gmail and other clients render `href="#"` as a same-page
 * anchor, so the user clicks and goes nowhere except a Gmail-internal
 * scroll — the exact symptom reported by VibeSEO on 2026-05-27.
 *
 * What we treat as broken:
 *   - missing href attribute
 *   - empty href (`""`)
 *   - `"#"` or `"#anything"` — same-page anchors are meaningless in email
 *   - `javascript:`, `data:`, `file:`, `vbscript:` — defence in depth, even
 *     though the legacy renderer doesn't sanitize HTML further; the new
 *     template pipeline already strips these
 *   - relative paths (`/foo`, `./bar`, `../baz`, `foo/bar`) — relative URLs
 *     have no defined base in an email context
 *
 * What we leave alone: any absolute `http(s)` or `mailto:` URL — including
 * ones that point at a different domain than the project. Cross-host links
 * are a separate concern (the cross-host check is a Step-2 follow-up once
 * we know the project's primary URL).
 */

/** Match an anchor's opening tag and its href value, case-insensitive. */
const ANCHOR_TAG = /<a\b([^>]*?)>/gi;
const HREF_ATTR = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;

/**
 * URL schemes that are valid in an email body. Everything else is rewritten
 * to the fallback URL — including relative paths, since email clients have
 * no defined base URL.
 */
const SAFE_SCHEMES = ['http:', 'https:', 'mailto:'];

export interface SanitizeResult {
  html: string;
  /** Number of anchor tags whose href was rewritten. */
  fixedCount: number;
  /** Sample of the broken href values that were rewritten — capped at 5,
   *  truncated to 80 chars each, for logging without leaking entire LLM
   *  output. Order matches the order they appeared in the body. */
  fixedSamples: string[];
}

/**
 * Rewrite anchor `href`s that point nowhere useful. Returns the modified
 * HTML plus a count + bounded sample of what was fixed so the caller can
 * log it. Pure — does not throw.
 */
export function sanitizeBodyHtmlLinks(html: string, fallbackUrl: string): SanitizeResult {
  if (!html.includes('<a')) {
    return { html, fixedCount: 0, fixedSamples: [] };
  }

  let fixedCount = 0;
  const fixedSamples: string[] = [];

  const out = html.replace(ANCHOR_TAG, (match, attrs: string) => {
    const hrefMatch = HREF_ATTR.exec(attrs);
    const currentHref = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? '') : null;

    if (currentHref === null) {
      // <a> with no href attribute at all — wrap content with the fallback.
      fixedCount++;
      if (fixedSamples.length < 5) fixedSamples.push('(missing href)');
      return `<a href="${escapeHrefAttr(fallbackUrl)}"${attrs}>`;
    }

    if (isUsableUrl(currentHref)) {
      return match;
    }

    fixedCount++;
    if (fixedSamples.length < 5) {
      fixedSamples.push(currentHref.length > 80 ? `${currentHref.slice(0, 80)}…` : currentHref);
    }
    // Replace only the href value, preserving every other attribute (class,
    // style, target, rel, data-*, etc.) the LLM may have written.
    const replacedAttrs = attrs.replace(HREF_ATTR, `href="${escapeHrefAttr(fallbackUrl)}"`);
    return `<a${replacedAttrs}>`;
  });

  return { html: out, fixedCount, fixedSamples };
}

function isUsableUrl(href: string): boolean {
  const trimmed = href.trim();
  if (trimmed === '') return false;
  if (trimmed === '#' || trimmed.startsWith('#')) return false;
  try {
    const parsed = new URL(trimmed);
    return SAFE_SCHEMES.includes(parsed.protocol);
  } catch {
    // Relative URLs (`/foo`, `./bar`, `foo/bar`) fail `new URL(…)` without
    // a base — they have no defined target in an email context, so we
    // rewrite them too.
    return false;
  }
}

/**
 * Minimal HTML attribute escape for the href slot — quotes and angle
 * brackets would break the surrounding tag. Anything else is left alone
 * because the fallback URL comes from `LlmDraftOutputSchema.cta_url` which
 * is already URL-validated.
 */
function escapeHrefAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
