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

  // Network fetch sequence after the 2026-05-25 deep-crawl change:
  //   1. homepage markdown fetch        (via extractFromUrl → fetch + markitdown)
  //   2. homepage RAW HTML fetch        (for link extraction by crawlSite)
  //   3. zero or more inner-page fetches (one per discovered link)
  //   4. explicit pricing fetch          (only when crawl didn't find it)
  //
  // To keep these tests focused on homepage/pricing pairing, the
  // homepage HTML responses below have NO `<a>` tags, so the crawler
  // discovers zero links and never fires step 3.

  it('returns homepageText and pricingText when both pages succeed', async () => {
    fakeMarkitdown.extract
      .mockResolvedValueOnce('# Homepage\n\n- Acme SaaS feature')
      .mockResolvedValueOnce('# Pricing\n\n- Starter $9/mo');

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>Acme SaaS</h1></body></html>')) // 1. homepage MD
      .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>Acme SaaS</h1></body></html>')) // 2. homepage HTML for crawl
      .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Plans</p></body></html>')); // 3. pricing MD

    const result = await fetcher.fetch('https://acme.example.com');

    expect(result.homepageText).toBeTruthy();
    expect(result.homepageText).toContain('Homepage');
    expect(result.pricingText).toBeTruthy();
    expect(result.pricingText).toContain('Pricing');
    expect(result.crawledPages).toEqual([]); // no `<a>` tags → no inner crawl
  });

  it('calls MarkitdownClient.extract with text/html mime for homepage bytes', async () => {
    fakeMarkitdown.extract.mockResolvedValue('# Home\n\n- item');

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>Acme</h1></body></html>'))
      .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>Acme</h1></body></html>'))
      .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Pricing</p></body></html>'));

    await fetcher.fetch('https://acme.example.com');

    // First markitdown call: homepage — should pass text/html
    const firstCallArgs = fakeMarkitdown.extract.mock.calls[0] as [Buffer, string, string];
    expect(firstCallArgs[1]).toBe('text/html');
  });

  it('returns homepageText with pricingText undefined when /pricing returns 404', async () => {
    fakeMarkitdown.extract.mockResolvedValueOnce('# Acme SaaS\n\n- main product');

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>Acme SaaS</h1></body></html>'))
      .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>Acme SaaS</h1></body></html>'))
      .mockResolvedValueOnce(mockErrorResponse(404));

    const result = await fetcher.fetch('https://acme.example.com');

    expect(result.homepageText).toContain('Acme SaaS');
    expect(result.pricingText).toBeUndefined();
  });

  it('propagates homepage failure as a hard error', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(mockErrorResponse(500));

    await expect(fetcher.fetch('https://acme.example.com')).rejects.toThrow();
  });

  it('explicit pricing fetch hits /pricing when crawl found no links', async () => {
    fakeMarkitdown.extract.mockResolvedValue('# Page\n\n- item');

    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Hello</p></body></html>')) // 1. homepage MD
      .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Hello</p></body></html>')) // 2. homepage HTML
      .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Pricing here</p></body></html>')); // 3. pricing MD
    global.fetch = fetchMock;

    await fetcher.fetch('https://acme.example.com/');

    // Third fetch call (index 2) should be the explicit /pricing.
    const thirdCallUrl = (fetchMock.mock.calls[2] as unknown[])[0] as string;
    expect(thirdCallUrl).toBe('https://acme.example.com/pricing');
  });

  it('soft-miss: succeeds with only homepageText when pricing extraction throws', async () => {
    fakeMarkitdown.extract
      .mockResolvedValueOnce('# Home\n\n- item')
      .mockRejectedValueOnce(new Error('extraction_failed'));

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>Acme</h1></body></html>'))
      .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>Acme</h1></body></html>'))
      .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Pricing</p></body></html>'));

    const result = await fetcher.fetch('https://acme.example.com');

    expect(result.homepageText).toContain('Home');
    expect(result.pricingText).toBeUndefined();
  });

  it('crawls inner same-host pages from homepage links', async () => {
    fakeMarkitdown.extract
      .mockResolvedValueOnce('# Home\n\nWelcome content')
      // Inner-page markdown must clear the 200-char "page too thin"
      // filter inside crawlSite, so each fixture body is padded.
      .mockResolvedValueOnce(
        '# Features\n\n' + 'Acme has a long list of features that customers love. '.repeat(8),
      )
      .mockResolvedValueOnce(
        '# About\n\n' + 'About Acme — our team and mission, written at length. '.repeat(8),
      )
      .mockResolvedValueOnce('# Pricing\n\nStarter plan with details');

    const htmlWithLinks = `
      <html><body>
        <a href="/features">Features</a>
        <a href="/about">About</a>
      </body></html>
    `;
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockBytesResponse('<html><body>Welcome</body></html>')) // 1. homepage MD
      .mockResolvedValueOnce(mockBytesResponse(htmlWithLinks)) // 2. homepage HTML
      .mockResolvedValueOnce(mockBytesResponse('<html><body>Features</body></html>')) // 3. features (high-value pattern)
      .mockResolvedValueOnce(mockBytesResponse('<html><body>About</body></html>')) // 4. about (high-value pattern)
      .mockResolvedValueOnce(mockBytesResponse('<html><body>Pricing</body></html>')); // 5. explicit pricing

    const result = await fetcher.fetch('https://acme.example.com');

    expect(result.crawledPages.length).toBe(2);
    const urls = result.crawledPages.map((p) => p.url);
    expect(urls).toContain('https://acme.example.com/features');
    expect(urls).toContain('https://acme.example.com/about');
  });
});
