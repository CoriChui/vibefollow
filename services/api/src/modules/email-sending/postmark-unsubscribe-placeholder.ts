/**
 * Broadcast-stream unsubscribe de-duplication.
 *
 * Postmark auto-appends its own unsubscribe footer link to EVERY message
 * sent through a BROADCAST message stream unless the body already contains
 * the `{{{ pm:unsubscribe }}}` placeholder. Our render pipeline already
 * emits a compliant unsubscribe link in the brand footer (and the
 * List-Unsubscribe header), so without intervention a broadcast recipient
 * sees TWO links: ours + Postmark's appended one.
 *
 * Fix: on broadcast sends, swap our footer's unsubscribe URL for the
 * Postmark placeholder. Postmark then renders exactly ONE link at our
 * footer's position and suppresses its auto-append. The placeholder is
 * a Postmark-managed link; our own token-based URL stays in the RFC 8058
 * `List-Unsubscribe` header (untouched), so the one-click header path
 * still routes through our endpoint.
 *
 * Transactional (`outbound`) streams do NOT auto-append and the
 * placeholder is not reliably processed there, so this rewrite is applied
 * ONLY for broadcast sends — transactional mail keeps our real token URL
 * in the body.
 *
 * The unsubscribe URL is sourced from the `List-Unsubscribe` header
 * (`<url>`), which every send sets, so this works for every footer
 * variant (brand footer, legacy 1-liner fallback, test-send boilerplate)
 * without coupling the sender to footer markup.
 */

export const PM_UNSUBSCRIBE_PLACEHOLDER = '{{{ pm:unsubscribe }}}';

/** Extract the bare URL from a `List-Unsubscribe` header value. */
export function unsubscribeUrlFromHeader(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  // RFC 8058 allows multiple comma-separated <…> entries (mailto: + https:).
  // We only manage the http(s) one — the mailto path is not in use here.
  const match = headerValue.match(/<\s*(https?:\/\/[^>]+?)\s*>/i);
  return match ? match[1] : null;
}

/**
 * Replace every occurrence of `unsubscribeUrl` in `body` with the Postmark
 * placeholder. Both the raw URL and its HTML-attribute-escaped form (`&`
 * → `&amp;`) are handled, since the brand footer escapes the URL when it
 * lands in an `href`.
 */
function replaceUrlWithPlaceholder(body: string, unsubscribeUrl: string): string {
  const escapedAttr = unsubscribeUrl.replace(/&/g, '&amp;');
  let out = body.split(unsubscribeUrl).join(PM_UNSUBSCRIBE_PLACEHOLDER);
  if (escapedAttr !== unsubscribeUrl) {
    out = out.split(escapedAttr).join(PM_UNSUBSCRIBE_PLACEHOLDER);
  }
  return out;
}

export interface DedupeResult {
  html: string;
  text: string;
}

/**
 * Swap our unsubscribe URL for the Postmark placeholder in both bodies so
 * Postmark renders exactly one unsubscribe link on broadcast sends.
 * No-op (returns the inputs unchanged) when no URL can be derived.
 */
export function applyBroadcastUnsubscribePlaceholder(
  html: string,
  text: string,
  unsubscribeUrl: string | null,
): DedupeResult {
  if (!unsubscribeUrl) return { html, text };
  return {
    html: replaceUrlWithPlaceholder(html, unsubscribeUrl),
    text: replaceUrlWithPlaceholder(text, unsubscribeUrl),
  };
}
