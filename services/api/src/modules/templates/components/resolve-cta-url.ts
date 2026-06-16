/**
 * resolveCtaUrl — resolve a CTA href to the first usable absolute URL.
 *
 * Accepts a primary candidate (e.g. whatever Claude generated) followed by
 * ordered fallbacks (e.g. project.homepageUrl, brandProfile.capturedFromUrl).
 * Returns the first value that is a valid absolute http(s) URL, or null when
 * every candidate fails the check.
 *
 * Why this exists:
 *   The AI generator produces `ctaUrl: '#'` when it has no real URL to use
 *   (see component-data-generator.service.ts fallbackSlots). `'#'` is
 *   meaningless in email — Gmail renders it as a same-page anchor and the
 *   user clicks and goes nowhere (reported by VibeSEO 2026-05-27). This
 *   helper resolves the hierarchy:
 *     1. LLM-generated URL (may be real or placeholder)
 *     2. project.homepageUrl (founder-supplied during onboarding)
 *     3. brandProfile.capturedFromUrl (the URL we scraped for brand data)
 *   and picks the first one that clears the bar: absolute https/http.
 *
 * Contract:
 *   resolveCtaUrl(candidate, ...fallbacks): string | null
 *   - Accepts any number of additional fallback strings (or null/undefined)
 *   - Returns null only when EVERY argument fails — caller must supply its
 *     own hard fallback (e.g. 'https://example.com') before passing to the
 *     MJML composer.
 */

/**
 * URL schemes considered valid for a CTA in email context.
 * `mailto:` is intentionally excluded — the purpose here is resolving a
 * click-through landing URL, not an email address.
 */
const VALID_SCHEMES = ['http:', 'https:'];

/**
 * Return true when `value` is a non-empty string that parses as an
 * absolute http(s) URL and does NOT collapse to a same-page anchor.
 *
 * Exported so callers that need to guard a resolved URL (e.g. the
 * StarterEmailRenderer fail-closed check) can reuse the same predicate
 * without re-implementing URL validation.
 */
export function isUsableCandidateUrl(value: string | null | undefined): boolean {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed === '' || trimmed === '#' || trimmed.startsWith('#')) return false;
  try {
    const parsed = new URL(trimmed);
    return VALID_SCHEMES.includes(parsed.protocol);
  } catch {
    return false;
  }
}

/**
 * Resolve the first usable absolute URL from `candidate` and any number
 * of additional fallbacks.
 *
 * @param candidate - Primary URL (e.g. LLM-generated ctaUrl). May be '#', empty, or null.
 * @param fallbacks - Ordered fallback URLs (e.g. project.homepageUrl, capturedFromUrl).
 * @returns The first valid absolute http(s) URL, or null when none qualify.
 */
export function resolveCtaUrl(
  candidate: string | null | undefined,
  ...fallbacks: Array<string | null | undefined>
): string | null {
  for (const url of [candidate, ...fallbacks]) {
    if (isUsableCandidateUrl(url)) return url!.trim();
  }
  return null;
}

/** Lowercased host of an absolute URL, or null when unparseable. */
function hostOf(value: string | null | undefined): string | null {
  if (!value || typeof value !== 'string') return null;
  try {
    return new URL(value.trim()).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Resolve a CTA URL that trusts the founder's ground-truth domain over a
 * model-generated guess.
 *
 *   1. Model URL usable AND same-host as a ground-truth URL → use it
 *      (preserves legitimate deep links surfaced from the knowledge base).
 *   2. Else any usable ground-truth URL → use the first one (bare homepage).
 *   3. Else model URL usable (no ground truth to compare at all) → use it.
 *   4. Else null (caller decides — never ship a placeholder like example.com).
 *
 * Why: resolveCtaUrl returns the first *usable* URL, so a valid-but-WRONG
 * absolute URL the model invents wins over the known-good homepage. This makes
 * ground truth authoritative and only honours the model's URL on-origin.
 */
export function pickGroundTruthCtaUrl(
  modelUrl: string | null | undefined,
  ...groundTruth: Array<string | null | undefined>
): string | null {
  const truth = groundTruth.filter(isUsableCandidateUrl).map((u) => (u as string).trim());
  if (isUsableCandidateUrl(modelUrl)) {
    const modelHost = hostOf(modelUrl);
    if (truth.length === 0) return (modelUrl as string).trim();
    if (modelHost !== null && truth.some((t) => hostOf(t) === modelHost)) {
      return (modelUrl as string).trim();
    }
  }
  return truth[0] ?? null;
}
