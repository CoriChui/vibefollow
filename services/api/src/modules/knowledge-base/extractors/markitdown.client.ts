import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';

interface SidecarSuccessBody {
  markdown: string;
  mime_type: string;
  byteCount: number;
}

interface SidecarErrorBody {
  code: string;
  message: string;
}

@Injectable()
export class MarkitdownClient {
  private readonly logger = new Logger(MarkitdownClient.name);
  private readonly extractUrl: string;
  private readonly timeoutMs: number;

  constructor(private readonly config: ConfigService<Env, true>) {
    const baseUrl: string = this.config.get('MARKITDOWN_URL', { infer: true });
    this.extractUrl = `${baseUrl}/extract`;
    this.timeoutMs = this.config.get('MARKITDOWN_TIMEOUT_MS', { infer: true });
  }

  /**
   * Sends a file buffer to the markitdown sidecar and returns the extracted markdown string.
   * Throws BadRequestException with error codes consistent with the legacy extractors.
   */
  async extract(buffer: Buffer, mimeType: string, filename?: string): Promise<string> {
    // Strip charset suffix before sending
    const normalisedMime = mimeType.split(';')[0]?.trim().toLowerCase() ?? mimeType;

    const form = new FormData();
    form.append('file', new Blob([buffer], { type: normalisedMime }), filename ?? 'upload');
    form.append('mime_type', normalisedMime);
    if (filename !== undefined) {
      form.append('filename', filename);
    }

    let response: Response;
    try {
      response = await fetch(this.extractUrl, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error({ error: message }, 'Markitdown sidecar request failed');
      throw new BadRequestException({
        code: 'extractor_unavailable',
        message: `Markitdown sidecar is unavailable: ${message}`,
      });
    }

    if (response.ok) {
      const body = (await response.json()) as SidecarSuccessBody;
      return body.markdown;
    }

    // Non-200 — map sidecar error codes to extractor codes
    let errorBody: SidecarErrorBody;
    try {
      errorBody = (await response.json()) as SidecarErrorBody;
    } catch {
      throw new BadRequestException({
        code: 'extractor_unavailable',
        message: `Markitdown sidecar returned HTTP ${response.status} with unparseable body`,
      });
    }

    switch (errorBody.code) {
      case 'unsupported_mime':
        throw new BadRequestException({
          code: 'unsupported_file_type',
          message: `File type '${normalisedMime}' is not supported by the extraction sidecar`,
        });
      case 'empty_payload':
        throw new BadRequestException({
          code: 'file_no_text',
          message: 'No content could be extracted: payload was empty',
        });
      case 'extraction_failed':
        throw new BadRequestException({
          code: 'file_no_text',
          message: 'No content could be extracted from the file',
        });
      default:
        throw new BadRequestException({
          code: 'extractor_unavailable',
          message: `Markitdown sidecar error: ${errorBody.message ?? errorBody.code}`,
        });
    }
  }
}
