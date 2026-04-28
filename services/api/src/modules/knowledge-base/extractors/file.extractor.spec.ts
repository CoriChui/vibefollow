import { extractFromFile } from './file.extractor.js';
import { BadRequestException } from '@nestjs/common';

// ── HTML fixture ──────────────────────────────────────────────────────────────

const HTML_FIXTURE = Buffer.from(
  '<html><head><title>Test</title></head><body><h1>Hello</h1><p>World content here.</p></body></html>',
  'utf-8',
);

// ── Minimal valid PDF (hand-crafted, just enough for pdf-parse to read) ───────
// We use a pre-built small PDF buffer that contains the word "PDF content"
// pdf-parse reads the text stream; we provide a real but minimal PDF.

// Actually we'll mock pdf-parse to avoid needing a real PDF binary
jest.mock('pdf-parse', () =>
  jest.fn().mockResolvedValue({ text: 'PDF content extracted from document' }),
);

// Mock mammoth to avoid needing real DOCX binary
jest.mock('mammoth', () => ({
  extractRawText: jest.fn().mockResolvedValue({
    value: 'DOCX content extracted from document',
    messages: [],
  }),
}));

describe('extractFromFile', () => {
  // ── HTML ──────────────────────────────────────────────────────────────────

  describe('text/html', () => {
    it('extracts text and strips tags', async () => {
      const text = await extractFromFile({
        buffer: HTML_FIXTURE,
        mimeType: 'text/html',
      });
      expect(text).toContain('Hello');
      expect(text).toContain('World content here');
      expect(text).not.toContain('<h1>');
      expect(text).not.toContain('<p>');
    });

    it('returns non-empty string', async () => {
      const text = await extractFromFile({ buffer: HTML_FIXTURE, mimeType: 'text/html' });
      expect(text.length).toBeGreaterThan(0);
    });

    it('handles charset suffix in mime type', async () => {
      const text = await extractFromFile({
        buffer: HTML_FIXTURE,
        mimeType: 'text/html; charset=utf-8',
      });
      expect(text).toContain('Hello');
    });
  });

  // ── PDF ───────────────────────────────────────────────────────────────────

  describe('application/pdf', () => {
    it('returns extracted text from PDF', async () => {
      const text = await extractFromFile({
        buffer: Buffer.from('%PDF-1.4 stub'),
        mimeType: 'application/pdf',
      });
      expect(text).toContain('PDF content');
      expect(text.length).toBeGreaterThan(0);
    });
  });

  // ── DOCX ──────────────────────────────────────────────────────────────────

  describe('application/vnd.openxmlformats-officedocument.wordprocessingml.document', () => {
    it('returns extracted text from DOCX', async () => {
      const text = await extractFromFile({
        buffer: Buffer.from('PK stub'),
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      expect(text).toContain('DOCX content');
      expect(text.length).toBeGreaterThan(0);
    });
  });

  // ── Unsupported types ─────────────────────────────────────────────────────

  describe('unsupported mime type', () => {
    it('throws BadRequestException for image/png', async () => {
      await expect(
        extractFromFile({ buffer: Buffer.from('fake'), mimeType: 'image/png' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws with code unsupported_file_type for text/csv', async () => {
      await expect(
        extractFromFile({ buffer: Buffer.from('a,b,c'), mimeType: 'text/csv' }),
      ).rejects.toMatchObject({ response: { code: 'unsupported_file_type' } });
    });

    it('throws for application/zip', async () => {
      await expect(
        extractFromFile({ buffer: Buffer.alloc(4), mimeType: 'application/zip' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
