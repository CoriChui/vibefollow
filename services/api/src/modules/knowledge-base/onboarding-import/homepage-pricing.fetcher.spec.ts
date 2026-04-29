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

  it('returns homepageText and pricingText when both pages succeed', async () => {
    fakeMarkitdown.extract
      .mockResolvedValueOnce('# Homepage\n\n- Acme SaaS feature')
      .mockResolvedValueOnce('# Pricing\n\n- Starter $9/mo');

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>Acme SaaS</h1></body></html>'))
      .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Plans</p></body></html>'));

    const result = await fetcher.fetch('https://acme.example.com');

    expect(result.homepageText).toBeTruthy();
    expect(result.homepageText).toContain('Homepage');
    expect(result.pricingText).toBeTruthy();
    expect(result.pricingText).toContain('Pricing');
  });

  it('calls MarkitdownClient.extract with text/html mime for homepage bytes', async () => {
    fakeMarkitdown.extract.mockResolvedValue('# Home\n\n- item');

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>Acme</h1></body></html>'))
      .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Pricing</p></body></html>'));

    await fetcher.fetch('https://acme.example.com');

    // First call: homepage — should pass text/html
    const firstCallArgs = fakeMarkitdown.extract.mock.calls[0] as [Buffer, string, string];
    expect(firstCallArgs[1]).toBe('text/html');
  });

  it('returns homepageText with pricingText undefined when /pricing returns 404', async () => {
    fakeMarkitdown.extract.mockResolvedValueOnce('# Acme SaaS\n\n- main product');

    global.fetch = jest
      .fn()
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

  it('builds /pricing URL by appending /pricing to homepage without trailing slash', async () => {
    fakeMarkitdown.extract.mockResolvedValue('# Page\n\n- item');

    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Hello</p></body></html>'))
      .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Pricing here</p></body></html>'));
    global.fetch = fetchMock;

    await fetcher.fetch('https://acme.example.com/');

    // Second call should be to /pricing
    const secondCallUrl = (fetchMock.mock.calls[1] as unknown[])[0] as string;
    expect(secondCallUrl).toBe('https://acme.example.com/pricing');
  });

  it('soft-miss: succeeds with only homepageText when pricing extraction throws', async () => {
    fakeMarkitdown.extract
      .mockResolvedValueOnce('# Home\n\n- item')
      .mockRejectedValueOnce(new Error('extraction_failed'));

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockBytesResponse('<html><body><h1>Acme</h1></body></html>'))
      .mockResolvedValueOnce(mockBytesResponse('<html><body><p>Pricing</p></body></html>'));

    const result = await fetcher.fetch('https://acme.example.com');

    expect(result.homepageText).toContain('Home');
    expect(result.pricingText).toBeUndefined();
  });
});
