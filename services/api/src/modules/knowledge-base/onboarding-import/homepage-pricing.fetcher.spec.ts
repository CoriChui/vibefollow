/**
 * HomepagePricingFetcher unit tests.
 * Uses global.fetch mock — no real HTTP calls.
 * Uses a fake MarkitdownClient injected via NestJS DI.
 * TZ=UTC set by jest.setup.cjs.
 */

// Set env before imports so ConfigModule validation passes.
process.env['JWT_SECRET'] = 'a'.repeat(40);
process.env['DATABASE_URL'] = 'postgresql://x:x@localhost/x';
process.env['ANTHROPIC_API_KEY'] = 'sk-ant-test';
process.env['OPENAI_API_KEY'] = 'sk-openai-test';
process.env['ENCRYPTION_KEY'] = 'a'.repeat(64);
process.env['NODE_ENV'] = 'test';
process.env['MARKITDOWN_URL'] = 'http://markitdown.test:8080';

// Mock dns/promises so SSRF guard resolves to a public IP.
jest.mock('dns/promises', () => ({
  lookup: jest.fn().mockResolvedValue({ address: '93.184.216.34', family: 4 }),
}));

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { parseEnv } from '@ai-revenue-manager/shared';
import { HomepagePricingFetcher } from './homepage-pricing.fetcher.js';
import { MarkitdownClient } from '../extractors/markitdown.client.js';

// ── Fake MarkitdownClient ─────────────────────────────────────────────────────

function makeFakeMarkitdown(markdown: string = '# Extracted\n\n- item 1\n- item 2') {
  return {
    extract: jest.fn().mockResolvedValue(markdown),
  };
}

// ── Fetch mock helpers ────────────────────────────────────────────────────────

function mockBytesResponse(body: string, contentType: string = 'text/html'): Response {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(body);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    body: stream,
    headers: new Headers({ 'Content-Type': contentType }),
  } as unknown as Response;
}

function mockErrorResponse(status: number): Response {
  return {
    ok: false,
    status,
    statusText: 'Error',
    body: null,
  } as unknown as Response;
}

// ── Test suite ────────────────────────────────────────────────────────────────

describe('HomepagePricingFetcher', () => {
  let fetcher: HomepagePricingFetcher;
  let fakeMarkitdown: ReturnType<typeof makeFakeMarkitdown>;

  beforeEach(async () => {
    fakeMarkitdown = makeFakeMarkitdown();

    const module: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: (config: Record<string, unknown>) => parseEnv(config),
        }),
      ],
      providers: [HomepagePricingFetcher, { provide: MarkitdownClient, useValue: fakeMarkitdown }],
    }).compile();

    fetcher = module.get(HomepagePricingFetcher);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ── fetchCore() ───────────────────────────────────────────────────────────

  describe('fetchCore()', () => {
    it('returns homepageText and pricingText when both succeed', async () => {
      fakeMarkitdown.extract
        .mockResolvedValueOnce('# Homepage\n\n- Acme SaaS feature')
        .mockResolvedValueOnce('# Pricing\n\n- Starter $9/mo');

      // fetchCore: (1) homepage fetch, (2) pricing fetch — each goes through
      // extractFromUrl which calls: fetch bytes → markitdown.extract
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>Acme SaaS</h1></body></html>')) // 1. homepage bytes
        .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Plans</p></body></html>')); // 2. pricing bytes

      const result = await fetcher.fetchCore('https://acme.example.com');

      expect(result.homepageText).toContain('Homepage');
      expect(result.pricingText).toContain('Pricing');
    });

    it('returns pricingText undefined when /pricing returns 404', async () => {
      fakeMarkitdown.extract.mockResolvedValueOnce('# Acme SaaS\n\n- main product');

      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>Acme SaaS</h1></body></html>')) // homepage
        .mockResolvedValueOnce(mockErrorResponse(404)); // pricing 404

      const result = await fetcher.fetchCore('https://acme.example.com');

      expect(result.homepageText).toContain('Acme SaaS');
      expect(result.pricingText).toBeUndefined();
    });

    it('propagates homepage failure as a hard error', async () => {
      global.fetch = jest.fn().mockResolvedValueOnce(mockErrorResponse(500));

      await expect(fetcher.fetchCore('https://acme.example.com')).rejects.toThrow();
    });

    it('fetches /pricing URL (not a crawl) — only 2 network round-trips', async () => {
      fakeMarkitdown.extract.mockResolvedValue('# Page\n\n- item');

      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Hello</p></body></html>')) // homepage
        .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Pricing here</p></body></html>')); // pricing
      global.fetch = fetchMock;

      await fetcher.fetchCore('https://acme.example.com/');

      // Only 2 fetches — no crawl
      expect(fetchMock.mock.calls).toHaveLength(2);
      const secondCallUrl = (fetchMock.mock.calls[1] as unknown[])[0] as string;
      expect(secondCallUrl).toBe('https://acme.example.com/pricing');
    });

    it('does NOT trigger an inner crawl (no 3rd network call)', async () => {
      fakeMarkitdown.extract.mockResolvedValue('# Page\n\n- item');

      const htmlWithLinks = `<html><body>
        <a href="/features">Features</a>
        <a href="/about">About</a>
      </body></html>`;

      // Even if the homepage HTML has links, fetchCore does not follow them
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(mockBytesResponse(htmlWithLinks))
        .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Pricing</p></body></html>'));
      global.fetch = fetchMock;

      await fetcher.fetchCore('https://acme.example.com');

      // Exactly 2 fetches — homepage + pricing only
      expect(fetchMock.mock.calls).toHaveLength(2);
    });
  });

  // ── crawlInner() ──────────────────────────────────────────────────────────

  describe('crawlInner()', () => {
    it('returns crawled inner pages (homepage links → pages)', async () => {
      fakeMarkitdown.extract
        .mockResolvedValueOnce('# Home\n\nWelcome content') // root markdown (crawlSite refetch)
        .mockResolvedValueOnce(
          '# Features\n\n' + 'Acme has a long list of features that customers love. '.repeat(8),
        )
        .mockResolvedValueOnce(
          '# About\n\n' + 'About Acme — our team and mission, written at length. '.repeat(8),
        );

      const htmlWithLinks = `
        <html><body>
          <a href="/features">Features</a>
          <a href="/about">About</a>
        </body></html>
      `;
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(mockBytesResponse('<html><body>Welcome</body></html>')) // root MD fetch
        .mockResolvedValueOnce(mockBytesResponse(htmlWithLinks)) // root HTML for link discovery
        .mockResolvedValueOnce(mockBytesResponse('<html><body>Features</body></html>')) // features
        .mockResolvedValueOnce(mockBytesResponse('<html><body>About</body></html>')); // about

      const pages = await fetcher.crawlInner('https://acme.example.com');

      expect(pages.length).toBe(2);
      const urls = pages.map((p) => p.url);
      expect(urls).toContain('https://acme.example.com/features');
      expect(urls).toContain('https://acme.example.com/about');
    });

    it('returns empty array when homepage has no internal links (SPA)', async () => {
      fakeMarkitdown.extract.mockResolvedValueOnce('# Home\n\nWelcome');

      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>SPA</h1></body></html>')) // root MD
        .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>SPA</h1></body></html>')); // root HTML

      const pages = await fetcher.crawlInner('https://acme.example.com');

      expect(pages).toEqual([]);
    });

    it('excludes the /pricing URL from crawled pages (dedup)', async () => {
      fakeMarkitdown.extract
        .mockResolvedValueOnce('# Home\n\nWelcome')
        .mockResolvedValueOnce(
          '# Pricing\n\nPlans here and more details about the plans available',
        );

      const htmlWithPricingLink = `<html><body>
        <a href="/pricing">Pricing</a>
      </body></html>`;
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(mockBytesResponse('<html><body>Home</body></html>')) // root MD
        .mockResolvedValueOnce(mockBytesResponse(htmlWithPricingLink)) // root HTML
        .mockResolvedValueOnce(mockBytesResponse('<html><body>Pricing</body></html>')); // /pricing page

      const pages = await fetcher.crawlInner('https://acme.example.com');

      // /pricing should be excluded since it's already seeded as pricingText
      const urls = pages.map((p) => p.url);
      expect(urls).not.toContain('https://acme.example.com/pricing');
    });
  });

  // ── fetch() (legacy combined) ─────────────────────────────────────────────
  //
  // fetch() runs fetchCore() and crawlInner() concurrently via Promise.all.
  // Because crawlSite() re-fetches the root URL (for markdown + HTML link
  // discovery), total network calls are: homepage MD + pricing MD (fetchCore)
  // + root MD + root HTML (crawlSite) + 0-N inner pages.
  //
  // To avoid flaky ordering in mocks, we use URL-keyed mockImplementation
  // for both fetch and markitdown.extract so concurrent calls get predictable
  // responses regardless of interleaving.

  describe('fetch() — legacy combined method', () => {
    it('returns homepageText and pricingText when both pages succeed', async () => {
      // markitdown returns content based on which URL's bytes it is processing.
      // crawlSite also calls extractFromUrl for the root → same homepage response.
      fakeMarkitdown.extract.mockImplementation(
        (_bytes: Buffer, _mime: string, filename: string) => {
          if (filename?.includes('pricing') || filename === 'https://acme.example.com/pricing') {
            return Promise.resolve('# Pricing\n\n- Starter $9/mo');
          }
          return Promise.resolve('# Homepage\n\n- Acme SaaS feature');
        },
      );

      // URL-keyed fetch: pricing URL returns pricing HTML; root HTML (for link
      // discovery) has no <a> tags so crawl discovers no inner pages.
      global.fetch = jest.fn().mockImplementation((url: string) => {
        if (url === 'https://acme.example.com/pricing') {
          return Promise.resolve(mockBytesResponse('<html><body><p>Plans</p></body></html>'));
        }
        // Homepage and root-HTML fetches (both from same URL)
        return Promise.resolve(mockBytesResponse('<html><body><h1>Acme SaaS</h1></body></html>'));
      });

      const result = await fetcher.fetch('https://acme.example.com');

      expect(result.homepageText).toContain('Homepage');
      expect(result.pricingText).toContain('Pricing');
      expect(result.crawledPages).toEqual([]); // no `<a>` tags → no inner crawl
    });

    it('returns homepageText with pricingText undefined when /pricing returns 404', async () => {
      fakeMarkitdown.extract.mockResolvedValue('# Acme SaaS\n\n- main product');

      global.fetch = jest.fn().mockImplementation((url: string) => {
        if (url === 'https://acme.example.com/pricing') {
          return Promise.resolve(mockErrorResponse(404));
        }
        return Promise.resolve(mockBytesResponse('<html><body><h1>Acme SaaS</h1></body></html>'));
      });

      const result = await fetcher.fetch('https://acme.example.com');

      expect(result.homepageText).toContain('Acme SaaS');
      expect(result.pricingText).toBeUndefined();
    });

    it('propagates homepage failure as a hard error', async () => {
      // Both fetchCore and crawlSite start with the homepage — either
      // failure propagates through fetch().
      global.fetch = jest.fn().mockResolvedValue(mockErrorResponse(500));

      await expect(fetcher.fetch('https://acme.example.com')).rejects.toThrow();
    });

    it('calls MarkitdownClient.extract with text/html mime for homepage bytes', async () => {
      fakeMarkitdown.extract.mockResolvedValue('# Home\n\n- item');

      global.fetch = jest
        .fn()
        .mockResolvedValue(mockBytesResponse('<html><body><h1>Acme</h1></body></html>'));

      await fetcher.fetch('https://acme.example.com');

      // First markitdown call: homepage — should pass text/html
      const firstCallArgs = fakeMarkitdown.extract.mock.calls[0] as [Buffer, string, string];
      expect(firstCallArgs[1]).toBe('text/html');
    });

    it('crawls inner same-host pages from homepage links', async () => {
      const htmlWithLinks = `
        <html><body>
          <a href="/features">Features</a>
          <a href="/about">About</a>
        </body></html>
      `;

      // Inner-page markdown must clear the 200-char "page too thin" filter.
      fakeMarkitdown.extract.mockImplementation(
        (_bytes: Buffer, _mime: string, filename?: string) => {
          if (filename === 'https://acme.example.com/pricing') {
            return Promise.resolve('# Pricing\n\nStarter plan with details');
          }
          if (filename === 'https://acme.example.com/features') {
            return Promise.resolve(
              '# Features\n\n' + 'Acme has a long list of features that customers love. '.repeat(8),
            );
          }
          if (filename === 'https://acme.example.com/about') {
            return Promise.resolve(
              '# About\n\n' + 'About Acme — our team and mission, written at length. '.repeat(8),
            );
          }
          return Promise.resolve('# Home\n\nWelcome content');
        },
      );

      global.fetch = jest.fn().mockImplementation((url: string) => {
        if (url === 'https://acme.example.com/features') {
          return Promise.resolve(mockBytesResponse('<html><body>Features</body></html>'));
        }
        if (url === 'https://acme.example.com/about') {
          return Promise.resolve(mockBytesResponse('<html><body>About</body></html>'));
        }
        if (url === 'https://acme.example.com/pricing') {
          return Promise.resolve(mockBytesResponse('<html><body>Pricing</body></html>'));
        }
        // Homepage: return HTML-with-links for the HTML fetch (crawl discovery),
        // and a simple body for the markitdown bytes fetch. Both use the same
        // URL so we return the richer HTML — markitdown ignores the links.
        return Promise.resolve(mockBytesResponse(htmlWithLinks));
      });

      const result = await fetcher.fetch('https://acme.example.com');

      expect(result.crawledPages.length).toBe(2);
      const urls = result.crawledPages.map((p) => p.url);
      expect(urls).toContain('https://acme.example.com/features');
      expect(urls).toContain('https://acme.example.com/about');
    });
  });
});
