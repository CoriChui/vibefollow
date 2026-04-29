import { extractFromFile } from './file.extractor.js';
import { BadRequestException } from '@nestjs/common';
import type { MarkitdownClient } from './markitdown.client.js';

// ── Fake MarkitdownClient ─────────────────────────────────────────────────────

function makeFakeClient(markdown = '# Extracted\n\nContent here.'): jest.Mocked<MarkitdownClient> {
  return {
    extract: jest.fn().mockResolvedValue(markdown),
  } as unknown as jest.Mocked<MarkitdownClient>;
}

// ── Fixtures ──────────────────────────────────────────────────────────────────

const HTML_FIXTURE = Buffer.from(
  '<html><head><title>Test</title></head><body><h1>Hello</h1><p>World content here.</p></body></html>',
  'utf-8',
);

const PDF_FIXTURE = Buffer.from('%PDF-1.4 stub');

const DOCX_FIXTURE = Buffer.from('PK stub');

describe('extractFromFile', () => {
  // ── HTML ──────────────────────────────────────────────────────────────────

  describe('text/html', () => {
    it('delegates to client.extract and returns markdown', async () => {
      const client = makeFakeClient('# Hello\n\nWorld content here.');
      const result = await extractFromFile({ buffer: HTML_FIXTURE, mimeType: 'text/html' }, client);

      expect(client.extract).toHaveBeenCalledWith(HTML_FIXTURE, 'text/html', undefined);
      expect(result).toContain('Hello');
      expect(result).toContain('World content here');
    });

    it('returns non-empty markdown string', async () => {
      const client = makeFakeClient('# Title\n\nSome text.');
      const result = await extractFromFile({ buffer: HTML_FIXTURE, mimeType: 'text/html' }, client);
      expect(result.length).toBeGreaterThan(0);
    });

    it('handles charset suffix in mime type — normalises before passing to client', async () => {
      const client = makeFakeClient('# Hello');
      await extractFromFile({ buffer: HTML_FIXTURE, mimeType: 'text/html; charset=utf-8' }, client);
      expect(client.extract).toHaveBeenCalledWith(HTML_FIXTURE, 'text/html', undefined);
    });
  });

  // ── PDF ───────────────────────────────────────────────────────────────────

  describe('application/pdf', () => {
    it('delegates to client.extract with application/pdf mime', async () => {
      const client = makeFakeClient('# PDF Content\n\n- Item one\n- Item two');
      const result = await extractFromFile(
        { buffer: PDF_FIXTURE, mimeType: 'application/pdf' },
        client,
      );
      expect(client.extract).toHaveBeenCalledWith(PDF_FIXTURE, 'application/pdf', undefined);
      expect(result).toContain('PDF Content');
    });

    it('passes optional filename to client', async () => {
      const client = makeFakeClient('# Report');
      await extractFromFile(
        { buffer: PDF_FIXTURE, mimeType: 'application/pdf', filename: 'report.pdf' },
        client,
      );
      expect(client.extract).toHaveBeenCalledWith(PDF_FIXTURE, 'application/pdf', 'report.pdf');
    });
  });

  // ── DOCX ──────────────────────────────────────────────────────────────────

  describe('application/vnd.openxmlformats-officedocument.wordprocessingml.document', () => {
    it('delegates to client.extract with DOCX mime', async () => {
      const client = makeFakeClient('# DOCX Content\n\n- List item');
      const result = await extractFromFile(
        {
          buffer: DOCX_FIXTURE,
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        },
        client,
      );
      expect(client.extract).toHaveBeenCalledWith(
        DOCX_FIXTURE,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        undefined,
      );
      expect(result).toContain('DOCX Content');
    });
  });

  // ── Unsupported mime — does NOT call client ───────────────────────────────

  describe('unsupported mime type', () => {
    it('throws BadRequestException for image/png without calling client', async () => {
      const client = makeFakeClient();
      await expect(
        extractFromFile({ buffer: Buffer.from('fake'), mimeType: 'image/png' }, client),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(client.extract).not.toHaveBeenCalled();
    });

    it('throws with code unsupported_file_type for text/csv', async () => {
      const client = makeFakeClient();
      await expect(
        extractFromFile({ buffer: Buffer.from('a,b,c'), mimeType: 'text/csv' }, client),
      ).rejects.toMatchObject({ response: { code: 'unsupported_file_type' } });
      expect(client.extract).not.toHaveBeenCalled();
    });

    it('throws for application/zip without calling client', async () => {
      const client = makeFakeClient();
      await expect(
        extractFromFile({ buffer: Buffer.alloc(4), mimeType: 'application/zip' }, client),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(client.extract).not.toHaveBeenCalled();
    });
  });

  // ── Empty buffer ──────────────────────────────────────────────────────────

  describe('empty buffer', () => {
    it('throws file_no_text without calling client when buffer is empty', async () => {
      const client = makeFakeClient();
      await expect(
        extractFromFile({ buffer: Buffer.alloc(0), mimeType: 'text/html' }, client),
      ).rejects.toMatchObject({ response: { code: 'file_no_text' } });
      expect(client.extract).not.toHaveBeenCalled();
    });
  });

  // ── Empty markdown from client ────────────────────────────────────────────

  describe('empty markdown returned from client', () => {
    it('throws file_no_text when client returns empty string', async () => {
      const client = makeFakeClient('');
      await expect(
        extractFromFile({ buffer: HTML_FIXTURE, mimeType: 'text/html' }, client),
      ).rejects.toMatchObject({ response: { code: 'file_no_text' } });
    });

    it('throws file_no_text when client returns whitespace-only string', async () => {
      const client = makeFakeClient('   \n  ');
      await expect(
        extractFromFile({ buffer: HTML_FIXTURE, mimeType: 'text/html' }, client),
      ).rejects.toMatchObject({ response: { code: 'file_no_text' } });
    });
  });
});
