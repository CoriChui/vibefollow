import { resolveCtaUrl } from '../resolve-cta-url.js';

const FALLBACK = 'https://acme.com';
// normalizePrimaryUrl runs the fallback through `new URL().toString()`, which
// appends the root path — `https://acme.com` → `https://acme.com/`.
const FALLBACK_NORM = 'https://acme.com/';

describe('resolveCtaUrl', () => {
  it('returns a valid absolute https candidate unchanged', () => {
    expect(resolveCtaUrl('https://acme.com/start', FALLBACK)).toBe('https://acme.com/start');
  });

  it('promotes a bare-hostname candidate to https', () => {
    expect(resolveCtaUrl('acme.com/start', FALLBACK)).toBe('https://acme.com/start');
  });

  // The VibeSEO failure mode: Claude (or the hardcoded fallbackSlots) emits "#"
  // as the CTA href, which renders as a dead same-page anchor in the inbox.
  it('rewrites href="#" to the fallback', () => {
    expect(resolveCtaUrl('#', FALLBACK)).toBe(FALLBACK_NORM);
  });

  it('rewrites an anchor fragment to the fallback', () => {
    expect(resolveCtaUrl('#start', FALLBACK)).toBe(FALLBACK_NORM);
  });

  it('rewrites an empty / whitespace candidate to the fallback', () => {
    expect(resolveCtaUrl('', FALLBACK)).toBe(FALLBACK_NORM);
    expect(resolveCtaUrl('   ', FALLBACK)).toBe(FALLBACK_NORM);
  });

  it('rewrites a relative path to the fallback', () => {
    expect(resolveCtaUrl('/start', FALLBACK)).toBe(FALLBACK_NORM);
  });

  it('rewrites a dangerous scheme to the fallback', () => {
    expect(resolveCtaUrl('javascript:alert(1)', FALLBACK)).toBe(FALLBACK_NORM);
  });

  it('rewrites null / undefined to the fallback', () => {
    expect(resolveCtaUrl(null, FALLBACK)).toBe(FALLBACK_NORM);
    expect(resolveCtaUrl(undefined, FALLBACK)).toBe(FALLBACK_NORM);
  });

  it('normalizes a bare-hostname fallback', () => {
    expect(resolveCtaUrl('#', 'acme.com')).toBe('https://acme.com/');
  });

  // Fallback chain: founder homepage first, then the brand-profile crawl
  // source. capturedFromUrl is the literal "manual_edit" for hand-edited
  // profiles, so it must be skipped like any other non-URL.
  it('walks multiple fallbacks and skips non-URL ones', () => {
    expect(resolveCtaUrl('#', null, 'https://acme.com/start')).toBe('https://acme.com/start');
    expect(resolveCtaUrl('#', 'manual_edit', 'https://acme.com/start')).toBe(
      'https://acme.com/start',
    );
  });

  // Genuine "we know nothing" case: no valid candidate AND no usable fallback.
  // Better to signal "no link" (null) than ship a dead href="#".
  it('returns null when neither candidate nor fallback is usable', () => {
    expect(resolveCtaUrl('#', null)).toBeNull();
    expect(resolveCtaUrl('', '#')).toBeNull();
  });
});
