/**
 * Unit tests for the pure helpers in site-crawler, plus crawlSite
 * integration tests that exercise the batched-fetch loop.
 *
 * extractInternalLinks + rankCrawlCandidates: pure functions, no I/O.
 * crawlSite: mocks extractFromUrl (module mock) + dns/promises + global.fetch
 * (for the internal fetchHtml root HTML call).
 */

import { extractInternalLinks, rankCrawlCandidates, crawlSite } from './site-crawler.js';
import type { MarkitdownClient } from './markitdown.client.js';

// ── Module mocks (must be before imports that use them) ──────────────────────

jest.mock('./url.extractor.js', () => ({
  extractFromUrl: jest.fn(),
}));

jest.mock('dns/promises', () => ({
  lookup: jest.fn(),
}));

import { extractFromUrl } from './url.extractor.js';
import { lookup } from 'dns/promises';

const mockExtractFromUrl = extractFromUrl as jest.MockedFunction<typeof extractFromUrl>;
const mockLookup = lookup as jest.MockedFunction<typeof lookup>;

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Build a fake MarkitdownClient (crawlSite passes it through to extractFromUrl). */
function makeClient(): jest.Mocked<MarkitdownClient> {
  return { extract: jest.fn() } as unknown as jest.Mocked<MarkitdownClient>;
}

/**
 * Create a global.fetch mock that returns the given HTML body for
 * any URL. Used to satisfy the internal fetchHtml call (root link discovery).
 */
function mockFetchHtml(html: string): void {
  const encoder = new TextEncoder();
  const data = encoder.encode(html);
  let consumed = false;
  const reader = {
    read: jest.fn(() => {
      if (!consumed) {
        consumed = true;
        return Promise.resolve({ done: false, value: data });
      }
      return Promise.resolve({ done: true, value: undefined });
    }),
    cancel: jest.fn().mockResolvedValue(undefined),
    releaseLock: jest.fn(),
  };
  (global.fetch as jest.Mock).mockResolvedValue({
    ok: true,
    status: 200,
    body: { getReader: () => reader },
  });
}

/** Minimal crawl options for tests. */
const BASE_OPTS = {
  maxPages: 12,
  timeoutMs: 5_000,
  maxBytes: 1_000_000,
  maxTotalBytes: 600_000,
} as const;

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

// ── crawlSite — batched inner-page fetch ─────────────────────────────────────

describe('crawlSite', () => {
  const ROOT = 'https://acme.io/';

  /**
   * Minimal HTML that exposes the given page paths as same-host links.
   * crawlSite calls fetchHtml internally (separate from extractFromUrl)
   * to get this HTML for link discovery.
   */
  function buildHtml(paths: string[]): string {
    const links = paths.map((p) => `<a href="${p}">link</a>`).join('\n');
    return `<html><body>${links}</body></html>`;
  }

  /**
   * Produce a markdown string that is guaranteed to be >= 200 bytes
   * (above the thin-page threshold) so pages are not skipped.
   */
  function fatMarkdown(tag: string): string {
    return `# ${tag}\n\n${'x'.repeat(250)}`;
  }

  beforeEach(() => {
    // resetAllMocks (not clearAllMocks) so queued mockResolvedValueOnce
    // entries from a prior test never leak into the next one.
    jest.resetAllMocks();
    global.fetch = jest.fn();
    // Allow the SSRF check inside fetchHtml to pass for acme.io.
    mockLookup.mockResolvedValue({ address: '93.184.216.34', family: 4 });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ── (a) 8 candidates, maxPages:12 — all fetches complete ─────────────────

  it('(a) fetches all 8 candidates when maxPages allows', async () => {
    const client = makeClient();
    const paths = Array.from({ length: 8 }, (_, i) => `/page-${i + 1}`);
    const htmlWithLinks = buildHtml(paths);

    // extractFromUrl call 1 = root, then one per inner page (8 more).
    mockExtractFromUrl.mockResolvedValueOnce(fatMarkdown('root'));
    paths.forEach((_, i) => {
      mockExtractFromUrl.mockResolvedValueOnce(fatMarkdown(`page-${i + 1}`));
    });
    mockFetchHtml(htmlWithLinks);

    const result = await crawlSite(ROOT, { ...BASE_OPTS, maxPages: 12 }, client);

    expect(result.rootMarkdown).toContain('root');
    // All 8 inner pages should be present (set equality — batch order within
    // the returned pages preserves ranked insertion order, but assert by set
    // to remain resilient to future ordering changes).
    const resultUrls = new Set(result.pages.map((p) => p.url));
    const expectedUrls = new Set(paths.map((p) => `https://acme.io${p}`));
    expect(resultUrls).toEqual(expectedUrls);
    expect(result.pages).toHaveLength(8);
  });

  // ── (b) one rejection in a batch doesn't lose its batch-mates ────────────

  it('(b) one rejection in a batch does not lose the other pages in that batch', async () => {
    const client = makeClient();
    // Four candidates → one batch of 4. Second URL will reject.
    const paths = ['/page-1', '/page-2', '/page-3', '/page-4'];
    mockFetchHtml(buildHtml(paths));

    // Root call succeeds.
    mockExtractFromUrl.mockResolvedValueOnce(fatMarkdown('root'));
    // Batch of 4: page-1 ok, page-2 rejects, page-3 ok, page-4 ok.
    mockExtractFromUrl
      .mockResolvedValueOnce(fatMarkdown('page-1'))
      .mockRejectedValueOnce(new Error('HTTP 500'))
      .mockResolvedValueOnce(fatMarkdown('page-3'))
      .mockResolvedValueOnce(fatMarkdown('page-4'));

    const result = await crawlSite(ROOT, { ...BASE_OPTS, maxPages: 12 }, client);

    const resultUrls = new Set(result.pages.map((p) => p.url));
    expect(resultUrls).toContain('https://acme.io/page-1');
    expect(resultUrls).not.toContain('https://acme.io/page-2'); // rejected
    expect(resultUrls).toContain('https://acme.io/page-3');
    expect(resultUrls).toContain('https://acme.io/page-4');
    expect(result.pages).toHaveLength(3);
  });

  // ── (c) maxPages:2 caps result set even when batch is larger ─────────────

  it('(c) maxPages:2 returns exactly 2 pages even though a 4-wide batch was launched', async () => {
    const client = makeClient();
    // Five candidates to ensure multiple batches exist.
    const paths = ['/p1', '/p2', '/p3', '/p4', '/p5'];
    mockFetchHtml(buildHtml(paths));

    mockExtractFromUrl.mockResolvedValueOnce(fatMarkdown('root'));
    // All inner pages resolve; assembly stops after maxPages.
    paths.forEach((_, i) => {
      mockExtractFromUrl.mockResolvedValueOnce(fatMarkdown(`p${i + 1}`));
    });

    const result = await crawlSite(ROOT, { ...BASE_OPTS, maxPages: 2 }, client);

    expect(result.pages).toHaveLength(2);
    // Pins the wasted-work contract: root + one full 4-wide batch were
    // fetched before assembly capped at maxPages (the 5th candidate is
    // never fetched because the next batch boundary checks pages.length).
    expect(mockExtractFromUrl).toHaveBeenCalledTimes(5);
  });

  // ── (d) byte budget: crossing page IS included, then loop stops ───────────

  it('(d) includes the page that crosses maxTotalBytes, then stops accumulating', async () => {
    const client = makeClient();
    // Three candidates. Each page markdown is ~300 bytes.
    const paths = ['/p1', '/p2', '/p3'];
    mockFetchHtml(buildHtml(paths));

    // root markdown: ~300 bytes
    const rootMd = 'r'.repeat(300);
    mockExtractFromUrl.mockResolvedValueOnce(rootMd);

    // page-1 fills 280 bytes (bytesUsed = 300+280 = 580).
    // maxTotalBytes = 600 → not yet exceeded after page-1.
    // page-2 adds 300 bytes (bytesUsed = 880 > 600) → crosses budget;
    //   current semantics: this page IS added, then the loop checks and stops.
    // page-3 should never be added.
    const page1Md = 'a'.repeat(280);
    const page2Md = 'b'.repeat(300);
    const page3Md = 'c'.repeat(300);
    mockExtractFromUrl
      .mockResolvedValueOnce(page1Md)
      .mockResolvedValueOnce(page2Md)
      .mockResolvedValueOnce(page3Md);

    const result = await crawlSite(
      ROOT,
      { ...BASE_OPTS, maxPages: 12, maxTotalBytes: 600 },
      client,
    );

    const urls = result.pages.map((p) => p.url);
    expect(urls).toContain('https://acme.io/p1');
    expect(urls).toContain('https://acme.io/p2'); // crosses budget but IS included
    expect(urls).not.toContain('https://acme.io/p3'); // stopped after budget crossed
  });
});
