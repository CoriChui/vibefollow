import { BadRequestException } from '@nestjs/common';
import pdfParse from 'pdf-parse';
import mammoth from 'mammoth';

export const SUPPORTED_MIME_TYPES = [
  'text/html',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
] as const;

export type SupportedMimeType = (typeof SUPPORTED_MIME_TYPES)[number];

export interface FileInput {
  buffer: Buffer;
  mimeType: string;
  filename?: string;
}

/**
 * Strips HTML tags and normalises whitespace.
 */
function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Extracts plain text from an uploaded file buffer.
 * Supports: text/html, application/pdf, DOCX.
 * Throws BadRequestException for unsupported mime types.
 */
export async function extractFromFile(input: FileInput): Promise<string> {
  const { buffer, mimeType } = input;

  // Normalise mime (strip charset suffix etc.)
  const normalised = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';

  if (normalised === 'text/html') {
    const html = buffer.toString('utf-8');
    const text = stripHtml(html);
    if (!text) {
      throw new BadRequestException({
        code: 'file_no_text',
        message: 'No text content could be extracted from the HTML file',
      });
    }
    return text;
  }

  if (normalised === 'application/pdf') {
    const result = await pdfParse(buffer);
    const text = result.text?.trim() ?? '';
    if (!text) {
      throw new BadRequestException({
        code: 'file_no_text',
        message: 'No text content could be extracted from the PDF',
      });
    }
    return text;
  }

  if (normalised === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    const result = await mammoth.extractRawText({ buffer });
    const text = result.value?.trim() ?? '';
    if (!text) {
      throw new BadRequestException({
        code: 'file_no_text',
        message: 'No text content could be extracted from the DOCX file',
      });
    }
    return text;
  }

  throw new BadRequestException({
    code: 'unsupported_file_type',
    message: `File type '${mimeType}' is not supported. Supported types: text/html, application/pdf, application/vnd.openxmlformats-officedocument.wordprocessingml.document`,
  });
}
