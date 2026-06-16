/**
 * rewriteCompositionCtaUrls unit tests.
 *
 * Covers: primary CTA rewrite, same-origin deep-link preservation,
 * secondary link drop, and the fail-closed onUnresolvable callback.
 * TZ=UTC enforced by jest.setup.cjs.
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
  it('replaces a "#" primary CTA url with the project homepageUrl', () => {
    const result = rewriteCompositionCtaUrls(makeComposition('#'), HOMEPAGE, neverCalled);
    const cta = result.components.find((c) => c.type === 'cta');
    expect(cta && cta.type === 'cta' && cta.url).toBe(HOMEPAGE);
  });

  it('replaces an empty-string primary CTA url with the project homepageUrl', () => {
    const result = rewriteCompositionCtaUrls(makeComposition(''), HOMEPAGE, neverCalled);
    const cta = result.components.find((c) => c.type === 'cta');
    expect(cta && cta.type === 'cta' && cta.url).toBe(HOMEPAGE);
  });

  it('replaces a cross-origin primary CTA url with the project homepageUrl', () => {
    const result = rewriteCompositionCtaUrls(
      makeComposition('https://hallucinated.example/path'),
      HOMEPAGE,
      neverCalled,
    );
    const cta = result.components.find((c) => c.type === 'cta');
    expect(cta && cta.type === 'cta' && cta.url).toBe(HOMEPAGE);
  });

  it('preserves a same-origin deep-link CTA url (does not replace with homepage)', () => {
    const deepLink = `${HOMEPAGE}/dashboard/start`;
    const result = rewriteCompositionCtaUrls(makeComposition(deepLink), HOMEPAGE, neverCalled);
    const cta = result.components.find((c) => c.type === 'cta');
    expect(cta && cta.type === 'cta' && cta.url).toBe(deepLink);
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

  it('preserves a valid same-origin secondary link', () => {
    const secondaryUrl = `${HOMEPAGE}/learn-more`;
    const result = rewriteCompositionCtaUrls(
      makeComposition(HOMEPAGE, secondaryUrl),
      HOMEPAGE,
      neverCalled,
    );
    const cta = result.components.find((c) => c.type === 'cta');
    expect(cta && cta.type === 'cta' && cta.secondaryLink?.url).toBe(secondaryUrl);
  });

  it('drops a cross-origin secondary link (different host than homepage) instead of substituting homepage', () => {
    // Fix 2: cross-origin secondary must be dropped, not rescued to homepage.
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
    // Primary CTA must survive unaffected
    expect(cta && cta.type === 'cta' && cta.url).toBe(HOMEPAGE);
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
