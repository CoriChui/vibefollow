import { extractFromUrl } from './url.extractor.js';
import { BadRequestException } from '@nestjs/common';

// Mock dns/promises.lookup for SSRF guard tests
jest.mock('dns/promises', () => ({
  lookup: jest.fn(),
}));

import { lookup } from 'dns/promises';

const mockLookup = lookup as jest.MockedFunction<typeof lookup>;

// ── Helpers ──────────────────────────────────────────────────────────────────

type ReadableStreamReadResult = { done: boolean; value?: Uint8Array };

/**
 * Creates a mock Response with a streaming body backed by a Uint8Array.
 * Supports ReadableStream reader API used by the extractor.
 */
function makeStreamResponse(body: string, status = 200): Response {
  const encoder = new TextEncoder();
  const data = encoder.encode(body);
  let consumed = false;

  const reader = {
    read: jest.fn(() => {
      if (!consumed) {
        consumed = true;
        return Promise.resolve({ done: false, value: data } as ReadableStreamReadResult);
      }
      return Promise.resolve({ done: true, value: undefined } as ReadableStreamReadResult);
    }),
    cancel: jest.fn().mockResolvedValue(undefined),
    releaseLock: jest.fn(),
  };

  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : `HTTP ${status}`,
    body: { getReader: () => reader },
    json: () => Promise.resolve({}),
    headers: new Headers(),
  } as unknown as Response;
}

function makeErrorResponse(status: number): Response {
  return {
    ok: false,
    status,
    statusText: `HTTP ${status}`,
    body: null,
    headers: new Headers(),
  } as unknown as Response;
}

describe('extractFromUrl', () => {
  const DEFAULT_OPTS = { timeoutMs: 5000, maxBytes: 1_000_000 };

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ── SSRF guard ────────────────────────────────────────────────────────────

  describe('SSRF guard', () => {
    it('rejects private IPs (10.x.x.x)', async () => {
      mockLookup.mockResolvedValue({ address: '10.0.0.1', family: 4 });

      await expect(
        extractFromUrl('http://internal.example.com/page', DEFAULT_OPTS),
      ).rejects.toMatchObject({
        response: { code: 'url_ssrf_blocked' },
      });
    });

    it('rejects localhost (127.0.0.1)', async () => {
      mockLookup.mockResolvedValue({ address: '127.0.0.1', family: 4 });

      await expect(extractFromUrl('http://localhost/secret', DEFAULT_OPTS)).rejects.toMatchObject({
        response: { code: 'url_ssrf_blocked' },
      });
    });

    it('rejects link-local IPs (169.254.x.x)', async () => {
      mockLookup.mockResolvedValue({ address: '169.254.1.1', family: 4 });

      await expect(
        extractFromUrl('http://metadata.example.com/', DEFAULT_OPTS),
      ).rejects.toMatchObject({
        response: { code: 'url_ssrf_blocked' },
      });
    });

    it('rejects IPv6 loopback (::1)', async () => {
      mockLookup.mockResolvedValue({ address: '::1', family: 6 });

      await expect(
        extractFromUrl('http://ipv6host.example.com/', DEFAULT_OPTS),
      ).rejects.toMatchObject({
        response: { code: 'url_ssrf_blocked' },
      });
    });

    it('allows public IPs', async () => {
      mockLookup.mockResolvedValue({ address: '93.184.216.34', family: 4 });
      (global.fetch as jest.Mock).mockResolvedValue(
        makeStreamResponse('<html><body><p>Hello World</p></body></html>'),
      );

      const text = await extractFromUrl('http://example.com/page', DEFAULT_OPTS);
      expect(text).toContain('Hello World');
    });

    it('does not call fetch before SSRF check passes', async () => {
      mockLookup.mockResolvedValue({ address: '192.168.1.1', family: 4 });

      await expect(extractFromUrl('http://lan.example.com/', DEFAULT_OPTS)).rejects.toMatchObject({
        response: { code: 'url_ssrf_blocked' },
      });

      expect(global.fetch).not.toHaveBeenCalled();
    });
  });

  // ── HTML extraction ───────────────────────────────────────────────────────

  describe('HTML extraction', () => {
    beforeEach(() => {
      mockLookup.mockResolvedValue({ address: '93.184.216.34', family: 4 });
    });

    it('strips HTML tags and returns plain text', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        makeStreamResponse(
          '<html><head><title>Page</title></head><body><h1>Title</h1><p>Content here.</p></body></html>',
        ),
      );

      const text = await extractFromUrl('http://example.com/article', DEFAULT_OPTS);
      expect(text).toContain('Title');
      expect(text).toContain('Content here');
      expect(text).not.toContain('<h1>');
    });

    it('strips <script> tags', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        makeStreamResponse(
          '<html><body><p>Visible</p><script>alert("evil")</script></body></html>',
        ),
      );

      const text = await extractFromUrl('http://example.com/scripts', DEFAULT_OPTS);
      expect(text).toContain('Visible');
      expect(text).not.toContain('alert');
      expect(text).not.toContain('<script>');
    });

    it('strips <style> tags', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        makeStreamResponse(
          '<html><head><style>body { color: red; }</style></head><body><p>Text</p></body></html>',
        ),
      );

      const text = await extractFromUrl('http://example.com/styled', DEFAULT_OPTS);
      expect(text).not.toContain('color: red');
      expect(text).toContain('Text');
    });
  });

  // ── Size cap ──────────────────────────────────────────────────────────────

  describe('size cap', () => {
    beforeEach(() => {
      mockLookup.mockResolvedValue({ address: '93.184.216.34', family: 4 });
    });

    it('rejects responses that exceed maxBytes', async () => {
      const bigContent = 'A'.repeat(200);
      (global.fetch as jest.Mock).mockResolvedValue(makeStreamResponse(bigContent));

      await expect(
        extractFromUrl('http://example.com/big', { timeoutMs: 5000, maxBytes: 100 }),
      ).rejects.toMatchObject({ response: { code: 'url_too_large' } });
    });
  });

  // ── Error cases ───────────────────────────────────────────────────────────

  describe('error cases', () => {
    beforeEach(() => {
      mockLookup.mockResolvedValue({ address: '93.184.216.34', family: 4 });
    });

    it('throws BadRequestException for non-200 response', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(makeErrorResponse(404));

      await expect(
        extractFromUrl('http://example.com/missing', DEFAULT_OPTS),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws for invalid URL', async () => {
      await expect(extractFromUrl('not-a-url', DEFAULT_OPTS)).rejects.toMatchObject({
        response: { code: 'invalid_url' },
      });
    });

    it('throws for DNS resolution failure', async () => {
      mockLookup.mockRejectedValue(new Error('ENOTFOUND'));

      await expect(
        extractFromUrl('http://nonexistent.invalid/', DEFAULT_OPTS),
      ).rejects.toMatchObject({ response: { code: 'url_dns_resolution_failed' } });
    });
  });
});
