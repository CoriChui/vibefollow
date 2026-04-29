import { BadRequestException } from '@nestjs/common';
import type { MarkitdownClient } from './markitdown.client.js';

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
 * Extracts Markdown from an uploaded file buffer via the markitdown sidecar.
 * Supports: text/html, application/pdf, DOCX.
 * Throws BadRequestException for unsupported mime types or empty output.
 */
export async function extractFromFile(input: FileInput, client: MarkitdownClient): Promise<string> {
  const { buffer, mimeType, filename } = input;

  // Normalise mime (strip charset suffix etc.)
  const normalised = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';

  if (!(SUPPORTED_MIME_TYPES as readonly string[]).includes(normalised)) {
    throw new BadRequestException({
      code: 'unsupported_file_type',
      message: `File type '${mimeType}' is not supported. Supported types: text/html, application/pdf, application/vnd.openxmlformats-officedocument.wordprocessingml.document`,
    });
  }

  if (buffer.length === 0) {
    throw new BadRequestException({
      code: 'file_no_text',
      message: 'No content could be extracted: file buffer is empty',
    });
  }

  const markdown = await client.extract(buffer, normalised, filename);

  if (markdown.trim() === '') {
    throw new BadRequestException({
      code: 'file_no_text',
      message: 'No text content could be extracted from the file',
    });
  }

  return markdown;
}
