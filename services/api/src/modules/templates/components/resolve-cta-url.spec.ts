/**
 * resolveCtaUrl boundary tests — protect the CTA-safety helper in
 * isolation. The renderer relies on this never returning '#', a relative
 * path, or a non-http(s) scheme.
 */

import { resolveCtaUrl, pickGroundTruthCtaUrl } from './resolve-cta-url.js';

describe('resolveCtaUrl', () => {
  describe('accepts valid absolute http(s) URLs', () => {
    it.each([
      ['https://acme.com', 'https://acme.com'],
      ['http://acme.com', 'http://acme.com'],
      ['https://app.acme.com/start?ref=email&x=1', 'https://app.acme.com/start?ref=email&x=1'],
      ['https://acme.com/path/to/page', 'https://acme.com/path/to/page'],
    ])('returns %s unchanged', (input, expected) => {
      expect(resolveCtaUrl(input)).toBe(expected);
    });

    it('trims surrounding whitespace from a valid URL', () => {
      expect(resolveCtaUrl('  https://acme.com  ')).toBe('https://acme.com');
    });
  });

  describe('rejects unusable candidates', () => {
    it.each([
      ['#', '#'],
      ['#frag', '#frag'],
      ['empty string', ''],
      ['whitespace only', '   '],
      ['absolute-path relative', '/relative'],
      ['bare relative path', 'relative/path'],
      ['javascript: scheme', 'javascript:alert(1)'],
      ['data: scheme', 'data:text/html,x'],
      ['ftp: scheme', 'ftp://x'],
    ])('%s → null when no fallback', (_label, input) => {
      expect(resolveCtaUrl(input)).toBeNull();
    });

    it('null → null', () => {
      expect(resolveCtaUrl(null)).toBeNull();
    });

    it('undefined → null', () => {
      expect(resolveCtaUrl(undefined)).toBeNull();
    });
  });

  describe('pickGroundTruthCtaUrl', () => {
    const HOME = 'https://acme.io';
    it('roots a same-origin model URL to the origin (path discarded)', () => {
      // Policy: even a same-domain path from the model is discarded — only the root is safe.
      expect(pickGroundTruthCtaUrl('https://acme.io/get-started', HOME)).toBe('https://acme.io/');
    });
    it('rejects an off-origin model URL and returns the ground-truth origin root', () => {
      expect(pickGroundTruthCtaUrl('https://example.com/signup', HOME)).toBe('https://acme.io/');
    });
    it('returns the origin root of the ground-truth URL when model URL is "#"/empty', () => {
      expect(pickGroundTruthCtaUrl('#', null, HOME)).toBe('https://acme.io/');
      expect(pickGroundTruthCtaUrl('', HOME)).toBe('https://acme.io/');
    });
    it('uses the model URL origin root as last resort when NO ground-truth exists at all', () => {
      expect(pickGroundTruthCtaUrl('https://whatever.com/x', null, undefined)).toBe(
        'https://whatever.com/',
      );
    });
    it('returns null when nothing is usable', () => {
      expect(pickGroundTruthCtaUrl('#', null, '')).toBeNull();
    });
    it('roots a ground-truth URL that itself has a path (e.g. captured URL with path)', () => {
      // homepage stored as https://acme.io/app → root is https://acme.io/
      expect(pickGroundTruthCtaUrl('#', 'https://acme.io/app')).toBe('https://acme.io/');
    });
    it('uses the first usable ground-truth (second arg) when first is null', () => {
      expect(pickGroundTruthCtaUrl('https://acme.io/x', null, 'https://acme.io')).toBe(
        'https://acme.io/',
      );
    });
  });

  describe('fallthrough across fallbacks', () => {
    it("resolveCtaUrl('#', 'https://acme.com') → 'https://acme.com'", () => {
      expect(resolveCtaUrl('#', 'https://acme.com')).toBe('https://acme.com');
    });

    it("resolveCtaUrl('#', null) → null", () => {
      expect(resolveCtaUrl('#', null)).toBeNull();
    });

    it('first valid fallback wins, skipping earlier invalid ones', () => {
      expect(resolveCtaUrl('#', '/relative', 'https://second.com', 'https://third.com')).toBe(
        'https://second.com',
      );
    });

    it('primary candidate wins when valid, even with valid fallbacks present', () => {
      expect(resolveCtaUrl('https://primary.com', 'https://fallback.com')).toBe(
        'https://primary.com',
      );
    });

    it('returns null when every candidate and fallback is unusable', () => {
      expect(resolveCtaUrl('#', '', '   ', '/x', null, undefined)).toBeNull();
    });
  });
});
