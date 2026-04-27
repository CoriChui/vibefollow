/**
 * HomepagePricingFetcher unit tests.
 * Uses global.fetch mock — no real HTTP calls.
 * TZ=UTC set by jest.setup.cjs.
 */

// Set env before imports so ConfigModule validation passes.
process.env['JWT_SECRET'] = 'a'.repeat(40);
process.env['DATABASE_URL'] = 'postgresql://x:x@localhost/x';
process.env['ANTHROPIC_API_KEY'] = 'sk-ant-test';
process.env['OPENAI_API_KEY'] = 'sk-openai-test';
process.env['ENCRYPTION_KEY'] = 'a'.repeat(64);
process.env['NODE_ENV'] = 'test';

// Mock dns/promises so SSRF guard resolves to a public IP.
jest.mock('dns/promises', () => ({
  lookup: jest.fn().mockResolvedValue({ address: '93.184.216.34', family: 4 }),
}));

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { parseEnv } from '@ai-revenue-manager/shared';
import { HomepagePricingFetcher } from './homepage-pricing.fetcher.js';

// ── Fetch mock helpers ────────────────────────────────────────────────────────

function mockHtmlResponse(html: string): Response {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(html);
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
    headers: new Headers({ 'Content-Type': 'text/html' }),
    // Minimal Response shape — only what extractFromUrl reads
  } as unknown as Response;
}

function mockErrorResponse(status: number): Response {
  return {
    ok: false,
    status,
    statusText: 'Not Found',
    body: null,
  } as unknown as Response;
}

// ── Test suite ────────────────────────────────────────────────────────────────

describe('HomepagePricingFetcher', () => {
  let fetcher: HomepagePricingFetcher;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: (config: Record<string, unknown>) => parseEnv(config),
        }),
      ],
      providers: [HomepagePricingFetcher],
    }).compile();

    fetcher = module.get(HomepagePricingFetcher);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns homepageText and pricingText when both pages succeed', async () => {
    const homepageHtml = '<html><body><h1>Acme SaaS</h1></body></html>';
    const pricingHtml = '<html><body><p>Plans: Starter $9/mo</p></body></html>';

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockHtmlResponse(homepageHtml))
      .mockResolvedValueOnce(mockHtmlResponse(pricingHtml));

    const result = await fetcher.fetch('https://acme.example.com');

    expect(result.homepageText).toBeTruthy();
    expect(result.homepageText).toContain('Acme SaaS');
    expect(result.pricingText).toBeTruthy();
    expect(result.pricingText).toContain('Starter');
  });

  it('returns homepageText with pricingText undefined when /pricing returns 404', async () => {
    const homepageHtml = '<html><body><h1>Acme SaaS</h1></body></html>';

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockHtmlResponse(homepageHtml))
      .mockResolvedValueOnce(mockErrorResponse(404));

    const result = await fetcher.fetch('https://acme.example.com');

    expect(result.homepageText).toContain('Acme SaaS');
    expect(result.pricingText).toBeUndefined();
  });

  it('propagates homepage failure as a hard error', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(mockErrorResponse(500));

    await expect(fetcher.fetch('https://acme.example.com')).rejects.toThrow();
  });

  it('builds /pricing URL by appending /pricing to homepage without trailing slash', async () => {
    const homepageHtml = '<html><body><p>Hello</p></body></html>';
    const pricingHtml = '<html><body><p>Pricing here</p></body></html>';

    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(mockHtmlResponse(homepageHtml))
      .mockResolvedValueOnce(mockHtmlResponse(pricingHtml));
    global.fetch = fetchMock;

    await fetcher.fetch('https://acme.example.com/');

    // Second call should be to /pricing
    const secondCallUrl = (fetchMock.mock.calls[1] as unknown[])[0] as string;
    expect(secondCallUrl).toBe('https://acme.example.com/pricing');
  });
});
