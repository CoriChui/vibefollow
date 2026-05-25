/**
 * Unit tests for the pure helpers in site-crawler.
 *
 * The integration (network-level) is exercised in the homepage-pricing
 * fetcher's own spec since this module wraps `extractFromUrl`. Here
 * we lock down the link-extraction + ranking invariants that don't
 * need any I/O.
 */

import { extractInternalLinks, rankCrawlCandidates } from './site-crawler.js';

const ROOT = 'https://acme.io/';

describe('extractInternalLinks', () => {
  it('extracts same-host hrefs and resolves relative paths', () => {
    const html = `
      <html><body>
        <a href="/pricing">Pricing</a>
        <a href="/features">Features</a>
        <a href="https://acme.io/docs">Docs</a>
      </body></html>
    `;
    const links = extractInternalLinks(html, ROOT);
    expect(links).toEqual(
      expect.arrayContaining([
        'https://acme.io/pricing',
        'https://acme.io/features',
        'https://acme.io/docs',
      ]),
    );
    expect(links).toHaveLength(3);
  });

  it('drops off-host links', () => {
    const html = `
      <a href="https://other.com/about">Other</a>
      <a href="/pricing">Pricing</a>
    `;
    expect(extractInternalLinks(html, ROOT)).toEqual(['https://acme.io/pricing']);
  });

  it('drops anchor-only, mailto, and javascript: URLs', () => {
    const html = `
      <a href="#section">Anchor</a>
      <a href="mailto:hi@acme.io">Email</a>
      <a href="javascript:alert(1)">XSS</a>
      <a href="/pricing">Pricing</a>
    `;
    expect(extractInternalLinks(html, ROOT)).toEqual(['https://acme.io/pricing']);
  });

  it('dedupes identical URLs and strips fragments', () => {
    const html = `
      <a href="/pricing">Pricing</a>
      <a href="/pricing#enterprise">Pricing Enterprise</a>
      <a href="/pricing">Pricing again</a>
    `;
    expect(extractInternalLinks(html, ROOT)).toEqual(['https://acme.io/pricing']);
  });

  it('excludes the root URL itself', () => {
    const html = `
      <a href="/">Home</a>
      <a href="https://acme.io">Home absolute</a>
      <a href="/features">Features</a>
    `;
    expect(extractInternalLinks(html, ROOT)).toEqual(['https://acme.io/features']);
  });

  it('handles malformed HTML without throwing', () => {
    // The regex consumes greedily within a single href="…" group. An
    // unterminated quote will eat downstream content but won't crash —
    // and our URL validator will reject the garbage match. We only
    // promise "doesn't throw", not perfect recovery.
    const html = `<a href="/ok">Ok</a> <a href= "/broken> ok? <a href="/also-ok">Also</a>`;
    expect(() => extractInternalLinks(html, ROOT)).not.toThrow();
    const links = extractInternalLinks(html, ROOT);
    expect(links).toContain('https://acme.io/ok');
  });

  it('returns empty for SPA-style empty body', () => {
    const html = `<html><body><div id="root"></div></body></html>`;
    expect(extractInternalLinks(html, ROOT)).toEqual([]);
  });
});

describe('rankCrawlCandidates', () => {
  it('promotes high-value paths to the front', () => {
    const input = [
      'https://acme.io/blog/post-1',
      'https://acme.io/legal',
      'https://acme.io/pricing',
      'https://acme.io/random',
      'https://acme.io/features',
      'https://acme.io/docs',
    ];
    const ranked = rankCrawlCandidates(input);
    // First three should be the high-value paths in their original order
    expect(ranked.slice(0, 3)).toEqual([
      'https://acme.io/pricing',
      'https://acme.io/features',
      'https://acme.io/docs',
    ]);
    // Last two should be the low-value paths
    expect(ranked.slice(-2)).toEqual(['https://acme.io/blog/post-1', 'https://acme.io/legal']);
  });

  it('keeps neutral paths in discovery order between tiers', () => {
    const input = [
      'https://acme.io/team',
      'https://acme.io/pricing',
      'https://acme.io/random-page',
      'https://acme.io/blog/post',
    ];
    const ranked = rankCrawlCandidates(input);
    expect(ranked[0]).toBe('https://acme.io/pricing'); // high
    expect(ranked[1]).toBe('https://acme.io/team'); // neutral, first
    expect(ranked[2]).toBe('https://acme.io/random-page'); // neutral, second
    expect(ranked[3]).toBe('https://acme.io/blog/post'); // low
  });

  it('demotes binary-asset URLs', () => {
    const input = [
      'https://acme.io/whitepaper.pdf',
      'https://acme.io/about',
      'https://acme.io/hero.png',
    ];
    const ranked = rankCrawlCandidates(input);
    expect(ranked[0]).toBe('https://acme.io/about');
    // Binary URLs slot at the bottom regardless of their discovery order.
    expect(ranked.slice(1)).toEqual(
      expect.arrayContaining(['https://acme.io/whitepaper.pdf', 'https://acme.io/hero.png']),
    );
  });

  it('preserves order when no high/low patterns match', () => {
    const input = ['https://acme.io/a', 'https://acme.io/b', 'https://acme.io/c'];
    expect(rankCrawlCandidates(input)).toEqual(input);
  });
});
