/**
 * rewriteCompositionCtaUrls — walk every CTA component in a Composition and
 * rewrite its url (and optional secondaryLink.url) through pickGroundTruthCtaUrl.
 *
 * This is the canonical, shared implementation used by both:
 *   - StarterEmailRenderer.renderComposition / renderFromSlots
 *   - TemplateRendererService.compileDraft
 *
 * Primary CTA — fail closed:
 *   Throws when neither the component url nor homepageUrl resolves to a usable
 *   absolute URL. The caller decides the error type:
 *     - StarterEmailRenderer throws a plain Error (internal)
 *     - TemplateRendererService throws TemplateCompileError('unresolvable_cta_url')
 *   The throw is triggered by a caller-supplied `onUnresolvable` hook so this
 *   module stays free of service-layer imports.
 *
 * Secondary CTA — non-fatal:
 *   An unresolvable secondary link is silently dropped (set to undefined).
 *   Secondary CTAs are optional; we must not pollute them with the homepage
 *   fallback (that would create two identical CTAs pointing at the same page).
 *
 * Returns a new Composition — does not mutate the input.
 */

import { pickGroundTruthCtaUrl, isUsableCandidateUrl } from './resolve-cta-url.js';
import type { Composition } from './types.js';

/**
 * Rewrite all CTA components in `composition`, resolving each url against
 * the project's `homepageUrl`.
 *
 * @param composition  - Source composition (not mutated).
 * @param homepageUrl  - The founder's domain from project.homepageUrl.
 * @param onUnresolvable - Called (and its return value thrown) when the primary
 *   CTA cannot be resolved. Must return an Error or throw directly.
 */
export function rewriteCompositionCtaUrls(
  composition: Composition,
  homepageUrl: string | null,
  onUnresolvable: () => never,
): Composition {
  const components = composition.components.map((c) => {
    if (c.type !== 'cta') return c;

    const resolvedUrl = pickGroundTruthCtaUrl(c.url, homepageUrl) ?? homepageUrl ?? c.url;
    if (!isUsableCandidateUrl(resolvedUrl)) {
      onUnresolvable();
    }

    // Secondary link: keep only when it points to its own legitimate destination —
    // i.e. same-origin deep link or otherwise accepted on its own merit.
    // A cross-origin secondary must be dropped, never rescued to the homepage:
    // that would produce two identical CTAs pointing at the same page.
    let secondaryLink = c.secondaryLink;
    if (secondaryLink) {
      const resolvedSecondary = isUsableCandidateUrl(secondaryLink.url)
        ? pickGroundTruthCtaUrl(secondaryLink.url, homepageUrl)
        : null;
      // Accept only when the resolved URL matches the secondary's own URL
      // (same-origin / same deep-link preserved). Anything else is dropped.
      const keep = resolvedSecondary !== null && resolvedSecondary === secondaryLink.url.trim();
      secondaryLink = keep ? { ...secondaryLink, url: resolvedSecondary } : undefined;
    }

    return { ...c, url: resolvedUrl, secondaryLink };
  });

  return { ...composition, components };
}
