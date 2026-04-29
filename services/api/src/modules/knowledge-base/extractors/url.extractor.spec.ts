import { extractFromUrl } from './url.extractor.js';
import { BadRequestException } from '@nestjs/common';
import type { MarkitdownClient } from './markitdown.client.js';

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
function makeStreamResponse(body: string, status = 200, contentType = 'text/html'): Response {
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

  const headers = new Headers({ 'content-type': contentType });

  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : `HTTP ${status}`,
    body: { getReader: () => reader },
    json: () => Promise.resolve({}),
    headers,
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

function makeFakeClient(markdown = '# Extracted\n\n- item'): jest.Mocked<MarkitdownClient> {
  return {
    extract: jest.fn().mockResolvedValue(markdown),
  } as unknown as jest.Mocked<MarkitdownClient>;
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
      const client = makeFakeClient();

      await expect(
        extractFromUrl('http://internal.example.com/page', DEFAULT_OPTS, client),
      ).rejects.toMatchObject({
        response: { code: 'url_ssrf_blocked' },
      });
    });

    it('rejects localhost (127.0.0.1)', async () => {
      mockLookup.mockResolvedValue({ address: '127.0.0.1', family: 4 });
      const client = makeFakeClient();

      await expect(
        extractFromUrl('http://localhost/secret', DEFAULT_OPTS, client),
      ).rejects.toMatchObject({
        response: { code: 'url_ssrf_blocked' },
      });
    });

    it('rejects link-local IPs (169.254.x.x)', async () => {
      mockLookup.mockResolvedValue({ address: '169.254.1.1', family: 4 });
      const client = makeFakeClient();

      await expect(
        extractFromUrl('http://metadata.example.com/', DEFAULT_OPTS, client),
      ).rejects.toMatchObject({
        response: { code: 'url_ssrf_blocked' },
      });
    });

    it('rejects IPv6 loopback (::1)', async () => {
      mockLookup.mockResolvedValue({ address: '::1', family: 6 });
      const client = makeFakeClient();

      await expect(
        extractFromUrl('http://ipv6host.example.com/', DEFAULT_OPTS, client),
      ).rejects.toMatchObject({
        response: { code: 'url_ssrf_blocked' },
      });
    });

    it('allows public IPs and returns client markdown', async () => {
      mockLookup.mockResolvedValue({ address: '93.184.216.34', family: 4 });
      (global.fetch as jest.Mock).mockResolvedValue(
        makeStreamResponse('<html><body><p>Hello World</p></body></html>'),
      );
      const client = makeFakeClient('# Hello World');

      const result = await extractFromUrl('http://example.com/page', DEFAULT_OPTS, client);
      expect(result).toBe('# Hello World');
    });

    it('does not call fetch before SSRF check passes', async () => {
      mockLookup.mockResolvedValue({ address: '192.168.1.1', family: 4 });
      const client = makeFakeClient();

      await expect(
        extractFromUrl('http://lan.example.com/', DEFAULT_OPTS, client),
      ).rejects.toMatchObject({
        response: { code: 'url_ssrf_blocked' },
      });

      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('does not call markitdown client before SSRF check passes', async () => {
      mockLookup.mockResolvedValue({ address: '10.0.0.1', family: 4 });
      const client = makeFakeClient();

      await expect(
        extractFromUrl('http://internal.example.com/', DEFAULT_OPTS, client),
      ).rejects.toMatchObject({ response: { code: 'url_ssrf_blocked' } });

      expect(client.extract).not.toHaveBeenCalled();
    });
  });

  // ── Happy path: client.extract called with fetched bytes ──────────────────

  describe('happy path', () => {
    beforeEach(() => {
      mockLookup.mockResolvedValue({ address: '93.184.216.34', family: 4 });
    });

    it('forwards fetched bytes and content-type to client.extract', async () => {
      const htmlBody = '<html><body><p>Content</p></body></html>';
      (global.fetch as jest.Mock).mockResolvedValue(
        makeStreamResponse(htmlBody, 200, 'text/html; charset=utf-8'),
      );
      const client = makeFakeClient('# Content');

      await extractFromUrl('http://example.com/article', DEFAULT_OPTS, client);

      expect(client.extract).toHaveBeenCalledWith(
        Buffer.from(htmlBody),
        'text/html; charset=utf-8',
        'http://example.com/article',
      );
    });

    it('returns the markdown from client.extract', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        makeStreamResponse('<html><body>text</body></html>'),
      );
      const client = makeFakeClient('# Title\n\nBody text here.');

      const result = await extractFromUrl('http://example.com/', DEFAULT_OPTS, client);
      expect(result).toBe('# Title\n\nBody text here.');
    });

    it('uses text/html as default content-type when header absent', async () => {
      const response = makeStreamResponse('some html', 200);
      // Override headers to return null for content-type
      jest.spyOn(response.headers, 'get').mockReturnValue(null);
      (global.fetch as jest.Mock).mockResolvedValue(response);
      const client = makeFakeClient('# Default');

      await extractFromUrl('http://example.com/', DEFAULT_OPTS, client);

      expect(client.extract).toHaveBeenCalledWith(
        expect.any(Buffer),
        'text/html',
        'http://example.com/',
      );
    });
  });

  // ── Empty markdown ─────────────────────────────────────────────────────────

  describe('empty markdown', () => {
    beforeEach(() => {
      mockLookup.mockResolvedValue({ address: '93.184.216.34', family: 4 });
    });

    it('throws url_no_text when client returns empty markdown', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(makeStreamResponse('<html></html>'));
      const client = makeFakeClient('');

      await expect(
        extractFromUrl('http://example.com/', DEFAULT_OPTS, client),
      ).rejects.toMatchObject({ response: { code: 'url_no_text' } });
    });

    it('throws url_no_text when client returns whitespace-only markdown', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(makeStreamResponse('<html></html>'));
      const client = makeFakeClient('   \n  ');

      await expect(
        extractFromUrl('http://example.com/', DEFAULT_OPTS, client),
      ).rejects.toMatchObject({ response: { code: 'url_no_text' } });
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
      const client = makeFakeClient();

      await expect(
        extractFromUrl('http://example.com/big', { timeoutMs: 5000, maxBytes: 100 }, client),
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
      const client = makeFakeClient();

      await expect(
        extractFromUrl('http://example.com/missing', DEFAULT_OPTS, client),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws for invalid URL', async () => {
      const client = makeFakeClient();
      await expect(extractFromUrl('not-a-url', DEFAULT_OPTS, client)).rejects.toMatchObject({
        response: { code: 'invalid_url' },
      });
    });

    it('throws for DNS resolution failure', async () => {
      mockLookup.mockRejectedValue(new Error('ENOTFOUND'));
      const client = makeFakeClient();

      await expect(
        extractFromUrl('http://nonexistent.invalid/', DEFAULT_OPTS, client),
      ).rejects.toMatchObject({ response: { code: 'url_dns_resolution_failed' } });
    });
  });
});
