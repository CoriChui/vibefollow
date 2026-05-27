/**
 * Normalize a founder-provided homepage URL into an absolute http(s) URL
 * suitable for handing to the LLM as the canonical CTA target.
 *
 * Founders type these into the onboarding wizard freehand — "acme.com",
 * "www.acme.com", "https://acme.com", "https://acme.com/", "Acme.com  " —
 * so we lightly clean before promoting to ground truth in the prompt.
 *
 * Returns null when the value is missing, blank, or can't be coerced into
 * a valid http(s) URL. Caller should omit the prompt section entirely on
 * null rather than emit a half-resolved string.
 */
export function normalizePrimaryUrl(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;

  // Reject any non-http(s) scheme up front — `mailto:`, `javascript:`, `ftp:`,
  // etc. shouldn't survive the auto-prefix step (otherwise `mailto:foo@bar`
  // would silently become `https://mailto:foo@bar` once `new URL(…)` parses
  // it as `user:password@host`).
  const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+\-.]*):/);
  if (schemeMatch && !['http', 'https'].includes(schemeMatch[1].toLowerCase())) {
    return null;
  }

  // Add a protocol if the founder typed a bare hostname (the common case).
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  // Reject placeholders that look like URLs but aren't real (`https://`,
  // `http://localhost`, IPs the LLM shouldn't be told to send users to).
  if (parsed.hostname === '' || parsed.hostname === 'localhost') return null;
  if (!parsed.hostname.includes('.')) return null;

  // Drop fragments — they have no meaning to a remote server and are a
  // common source of accidental noise.
  parsed.hash = '';

  return parsed.toString();
}
