import { Injectable } from '@nestjs/common';
import { MarkitdownClient } from './extractors/markitdown.client.js';

export interface FileForConversion {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}

/**
 * Thin wrapper around MarkitdownClient that converts an uploaded file buffer
 * to a Markdown string.  Used by the extract/commit endpoints; the underlying
 * MarkitdownClient is shared with the existing URL-ingestion path.
 */
@Injectable()
export class MarkitdownClientService {
  constructor(private readonly markitdown: MarkitdownClient) {}

  /**
   * POST the file to the markitdown sidecar and return extracted Markdown.
   * Throws BadRequestException on sidecar errors (delegated to MarkitdownClient).
   */
  async convertToMarkdown(file: FileForConversion): Promise<string> {
    return this.markitdown.extract(file.buffer, file.mimeType, file.filename);
  }
}
