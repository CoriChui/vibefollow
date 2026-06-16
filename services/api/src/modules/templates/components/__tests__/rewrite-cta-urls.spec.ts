/**
 * rewriteCompositionCtaUrls unit tests.
 *
 * Covers: primary CTA rewrite (always rooted to origin), secondary link drop,
 * and the fail-closed onUnresolvable callback.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Root-only policy (2026-06-16): pickGroundTruthCtaUrl always returns the
 * ORIGIN ROOT of the ground-truth URL. Same-domain paths from the model are
 * discarded — the model can hallucinate a plausible path that 404s, but the
 * domain root always resolves. As a consequence, secondary deep links are
 * NEVER equal to their own rooted form, so the keep-rule in rewrite-cta-urls.ts
 * (`resolved === sec.url.trim()`) is never satisfied for a path URL — secondaries
 * with paths are therefore dropped by the root-only policy.
 */

import { rewriteCompositionCtaUrls } from '../rewrite-cta-urls.js';
import type { Composition } from '../types.js';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function makeComposition(ctaUrl: string, secondaryUrl?: string): Composition {
  return {
    vibe: 'minimal',
    components: [
      { id: id(1), type: 'preheader', text: 'Welcome' },
      { id: id(2), type: 'greeting', text: 'Hi,' },
      { id: id(3), type: 'body', paragraphs: ['Body text.'] },
      {
        id: id(4),
        type: 'cta',
        variant: 'button',
        label: 'Go',
        url: ctaUrl,
        ...(secondaryUrl ? { secondaryLink: { label: 'Learn more', url: secondaryUrl } } : {}),
      },
      { id: id(5), type: 'signature', name: 'Team' },
      { id: id(6), type: 'footer' },
    ],
  };
}

const HOMEPAGE = 'https://acme.io';
const neverCalled = (): never => {
  throw new Error('onUnresolvable should not have been called');
};

describe('rewriteCompositionCtaUrls', () => {
  it('replaces a "#" primary CTA url with the homepage origin root', () => {
    const result = rewriteCompositionCtaUrls(makeComposition('#'), HOMEPAGE, neverCalled);
    const cta = result.components.find((c) => c.type === 'cta');
    expect(cta && cta.type === 'cta' && cta.url).toBe('https://acme.io/');
  });

  it('replaces an empty-string primary CTA url with the homepage origin root', () => {
    const result = rewriteCompositionCtaUrls(makeComposition(''), HOMEPAGE, neverCalled);
    const cta = result.components.find((c) => c.type === 'cta');
    expect(cta && cta.type === 'cta' && cta.url).toBe('https://acme.io/');
  });

  it('replaces a cross-origin primary CTA url with the homepage origin root', () => {
    const result = rewriteCompositionCtaUrls(
      makeComposition('https://hallucinated.example/path'),
      HOMEPAGE,
      neverCalled,
    );
    const cta = result.components.find((c) => c.type === 'cta');
    expect(cta && cta.type === 'cta' && cta.url).toBe('https://acme.io/');
  });

  it('roots a same-origin deep-link CTA url to the homepage origin (path discarded)', () => {
    // Root-only policy: even a same-domain path is rooted — the model can
    // hallucinate a plausible path that 404s; the domain root always resolves.
    const deepLink = `${HOMEPAGE}/dashboard/start`;
    const result = rewriteCompositionCtaUrls(makeComposition(deepLink), HOMEPAGE, neverCalled);
    const cta = result.components.find((c) => c.type === 'cta');
    expect(cta && cta.type === 'cta' && cta.url).toBe('https://acme.io/');
  });

  it('calls onUnresolvable when neither the CTA url nor homepageUrl is usable', () => {
    const onUnresolvable = jest.fn((): never => {
      throw new Error('unresolvable_cta_url');
    });
    expect(() => rewriteCompositionCtaUrls(makeComposition('#'), null, onUnresolvable)).toThrow(
      'unresolvable_cta_url',
    );
    expect(onUnresolvable).toHaveBeenCalledTimes(1);
  });

  it('drops a broken secondary link instead of throwing', () => {
    const result = rewriteCompositionCtaUrls(makeComposition(HOMEPAGE, '#'), HOMEPAGE, neverCalled);
    const cta = result.components.find((c) => c.type === 'cta');
    expect(cta && cta.type === 'cta' && cta.secondaryLink).toBeUndefined();
  });

  it('drops a same-origin secondary deep link (root-only policy — resolved root ≠ original path)', () => {
    // Root-only policy: pickGroundTruthCtaUrl roots the secondary to 'https://acme.io/'.
    // The keep-rule is `resolved === sec.url.trim()` → 'https://acme.io/' !== 'https://acme.io/learn-more'
    // → secondary is dropped. This is intentional: we cannot guarantee the path resolves.
    const secondaryUrl = `${HOMEPAGE}/learn-more`;
    const result = rewriteCompositionCtaUrls(
      makeComposition(HOMEPAGE, secondaryUrl),
      HOMEPAGE,
      neverCalled,
    );
    const cta = result.components.find((c) => c.type === 'cta');
    expect(cta && cta.type === 'cta' && cta.secondaryLink).toBeUndefined();
  });

  it('drops a cross-origin secondary link (different host than homepage) instead of substituting homepage', () => {
    // cross-origin secondary must be dropped, not rescued to homepage.
    // A secondary rescued to the homepage would produce two identical CTAs.
    const crossOriginSecondary = 'https://other-domain.example/promo';
    const result = rewriteCompositionCtaUrls(
      makeComposition(HOMEPAGE, crossOriginSecondary),
      HOMEPAGE,
      neverCalled,
    );
    const cta = result.components.find((c) => c.type === 'cta');
    // Secondary must be dropped — not substituted with HOMEPAGE
    expect(cta && cta.type === 'cta' && cta.secondaryLink).toBeUndefined();
    // Primary CTA must be rooted to origin
    expect(cta && cta.type === 'cta' && cta.url).toBe('https://acme.io/');
  });

  it('does not mutate the input composition', () => {
    const original = makeComposition('#');
    const originalCta = original.components.find((c) => c.type === 'cta');
    rewriteCompositionCtaUrls(original, HOMEPAGE, neverCalled);
    // Original must still have '#'
    expect(originalCta && originalCta.type === 'cta' && originalCta.url).toBe('#');
  });

  it('passes through non-CTA components unmodified', () => {
    const original = makeComposition(HOMEPAGE);
    const result = rewriteCompositionCtaUrls(original, HOMEPAGE, neverCalled);
    const originalNonCtas = original.components.filter((c) => c.type !== 'cta');
    const resultNonCtas = result.components.filter((c) => c.type !== 'cta');
    expect(resultNonCtas).toEqual(originalNonCtas);
  });
});
