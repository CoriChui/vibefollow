import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { MarkitdownClient } from './markitdown.client.js';

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    headers: new Headers(),
  } as unknown as Response;
}

describe('MarkitdownClient', () => {
  let client: MarkitdownClient;

  beforeEach(async () => {
    global.fetch = jest.fn();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MarkitdownClient,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'MARKITDOWN_URL') return 'http://localhost:8080';
              if (key === 'MARKITDOWN_TIMEOUT_MS') return 5000;
              return undefined;
            }),
          },
        },
      ],
    }).compile();

    client = module.get<MarkitdownClient>(MarkitdownClient);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ── Happy path ─────────────────────────────────────────────────────────────

  describe('extract — 200 success', () => {
    it('returns the markdown string from the sidecar response', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        makeJsonResponse({ markdown: '# Hello\n\nWorld', mime_type: 'text/html', byteCount: 100 }),
      );

      const result = await client.extract(Buffer.from('<h1>Hello</h1>'), 'text/html');

      expect(result).toBe('# Hello\n\nWorld');
    });

    it('POSTs to /extract on the configured URL', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        makeJsonResponse({ markdown: '# Doc', mime_type: 'application/pdf', byteCount: 50 }),
      );

      await client.extract(Buffer.from('%PDF'), 'application/pdf', 'sample.pdf');

      expect(global.fetch).toHaveBeenCalledWith(
        'http://localhost:8080/extract',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    it('multipart body contains file bytes and mime_type field', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        makeJsonResponse({ markdown: 'content', mime_type: 'text/html', byteCount: 5 }),
      );

      const buffer = Buffer.from('hello');
      await client.extract(buffer, 'text/html');

      const callArgs = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
      const body = callArgs[1].body as FormData;
      expect(body).toBeInstanceOf(FormData);
      expect(body.get('mime_type')).toBe('text/html');
      // file field should be present
      expect(body.get('file')).toBeTruthy();
    });

    it('includes filename field when provided', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        makeJsonResponse({ markdown: 'doc', mime_type: 'application/pdf', byteCount: 3 }),
      );

      await client.extract(Buffer.from('stub'), 'application/pdf', 'report.pdf');

      const callArgs = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
      const body = callArgs[1].body as FormData;
      expect(body.get('filename')).toBe('report.pdf');
    });

    it('strips charset suffix from mime before sending', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        makeJsonResponse({ markdown: 'text', mime_type: 'text/html', byteCount: 4 }),
      );

      await client.extract(Buffer.from('test'), 'text/html; charset=utf-8');

      const callArgs = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
      const body = callArgs[1].body as FormData;
      expect(body.get('mime_type')).toBe('text/html');
    });
  });

  // ── 400 error code mapping ──────────────────────────────────────────────────

  describe('extract — sidecar 400 errors', () => {
    it('maps unsupported_mime → BadRequestException with code unsupported_file_type', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        makeJsonResponse({ code: 'unsupported_mime', message: 'Not supported' }, 400),
      );

      await expect(client.extract(Buffer.from('data'), 'image/png')).rejects.toMatchObject({
        response: { code: 'unsupported_file_type' },
      });
    });

    it('maps empty_payload → BadRequestException with code file_no_text', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        makeJsonResponse({ code: 'empty_payload', message: 'Payload was empty' }, 400),
      );

      await expect(client.extract(Buffer.from(''), 'text/html')).rejects.toMatchObject({
        response: { code: 'file_no_text' },
      });
    });

    it('maps extraction_failed → BadRequestException with code file_no_text', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        makeJsonResponse({ code: 'extraction_failed', message: 'Extraction failed' }, 400),
      );

      await expect(client.extract(Buffer.from('corrupt'), 'application/pdf')).rejects.toMatchObject(
        { response: { code: 'file_no_text' } },
      );
    });

    it('maps unknown sidecar error → BadRequestException with code extractor_unavailable', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        makeJsonResponse({ code: 'internal_error', message: 'Something broke' }, 400),
      );

      await expect(client.extract(Buffer.from('data'), 'text/html')).rejects.toMatchObject({
        response: { code: 'extractor_unavailable' },
      });
    });
  });

  // ── Network / timeout errors ───────────────────────────────────────────────

  describe('extract — network errors', () => {
    it('throws extractor_unavailable when fetch throws (network error)', async () => {
      (global.fetch as jest.Mock).mockRejectedValue(new Error('ECONNREFUSED'));

      await expect(client.extract(Buffer.from('data'), 'text/html')).rejects.toMatchObject({
        response: { code: 'extractor_unavailable' },
      });
    });

    it('throws extractor_unavailable (BadRequestException) when AbortSignal fires (timeout)', async () => {
      const abortErr = Object.assign(new Error('This operation was aborted'), {
        name: 'AbortError',
      });
      (global.fetch as jest.Mock).mockRejectedValue(abortErr);

      await expect(client.extract(Buffer.from('data'), 'application/pdf')).rejects.toBeInstanceOf(
        BadRequestException,
      );

      await expect(client.extract(Buffer.from('data'), 'application/pdf')).rejects.toMatchObject({
        response: { code: 'extractor_unavailable' },
      });
    });
  });
});
