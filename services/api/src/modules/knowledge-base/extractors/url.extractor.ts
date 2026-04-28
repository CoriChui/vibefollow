import { BadRequestException, Logger } from '@nestjs/common';
import { lookup } from 'dns/promises';
import { isPrivateIp } from '../../../common/geoip/private-ip.js';

const logger = new Logger('UrlExtractor');

/**
 * Strips HTML tags and normalises whitespace.
 * Removes <script>, <style>, <head> blocks first, then strips remaining tags.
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

export interface FetchUrlOptions {
  timeoutMs: number;
  maxBytes: number;
}

/**
 * Fetches a URL, enforcing SSRF guards (rejects private/loopback IPs),
 * timeout, and maximum response size.
 * @returns Plain text extracted from the HTML response.
 */
export async function extractFromUrl(url: string, opts: FetchUrlOptions): Promise<string> {
  // Parse and validate URL structure
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new BadRequestException({ code: 'invalid_url', message: 'Provided URL is not valid' });
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BadRequestException({
      code: 'invalid_url_scheme',
      message: 'Only http and https URLs are allowed',
    });
  }

  // SSRF guard: resolve hostname to IP and check
  let resolvedIp: string;
  try {
    const result = await lookup(parsed.hostname);
    resolvedIp = result.address;
  } catch {
    throw new BadRequestException({
      code: 'url_dns_resolution_failed',
      message: 'Failed to resolve hostname',
    });
  }

  if (isPrivateIp(resolvedIp)) {
    logger.warn({ hostname: parsed.hostname, resolvedIp }, 'SSRF guard: rejecting private IP');
    throw new BadRequestException({
      code: 'url_ssrf_blocked',
      message: 'Requests to private or internal IP addresses are not allowed',
    });
  }

  // Fetch with timeout
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);

  let response: Response;
  try {
    response = await fetch(url, { signal: controller.signal });
  } catch (err) {
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || err.message.includes('aborted'));
    if (isAbort) {
      throw new BadRequestException({
        code: 'url_fetch_timeout',
        message: `URL fetch timed out after ${opts.timeoutMs}ms`,
      });
    }
    throw new BadRequestException({
      code: 'url_fetch_failed',
      message: 'Failed to fetch the provided URL',
    });
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    throw new BadRequestException({
      code: 'url_fetch_error',
      message: `URL returned HTTP ${response.status}`,
    });
  }

  // Stream response, capping at maxBytes
  const reader = response.body?.getReader();
  if (!reader) {
    throw new BadRequestException({ code: 'url_empty_body', message: 'URL returned empty body' });
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > opts.maxBytes) {
        reader.cancel().catch(() => undefined);
        throw new BadRequestException({
          code: 'url_too_large',
          message: `Response exceeds ${opts.maxBytes} byte limit`,
        });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  const html = buffer.toString('utf-8');
  const text = stripHtml(html);

  if (!text) {
    throw new BadRequestException({
      code: 'url_no_text',
      message: 'No text content could be extracted from the URL',
    });
  }

  return text;
}
