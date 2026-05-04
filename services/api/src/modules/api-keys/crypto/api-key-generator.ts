import { randomBytes } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; // base62

/**
 * Generate 32 cryptographically random base62 characters using rejection sampling.
 * Only accepts bytes < 248 (4 * 62 = 248), then mod 62 to avoid modulo bias.
 */
function generateRandomBase62(length = 32): string {
  const out: string[] = [];
  let buf = randomBytes(64); // pull more than needed; reject biased bytes
  let i = 0;
  while (out.length < length) {
    if (i >= buf.length) {
      // refill — should be rare given 64 bytes for 32 chars after rejection
      buf = randomBytes(64);
      i = 0;
    }
    const b = buf[i++];
    if (b < 248) out.push(ALPHABET[b % 62]);
  }
  return out.join('');
}

/** Generate an ingest API key: prefix `sk_` + 32 base62 chars (total length 35). */
export function generateIngestKey(): string {
  return `sk_${generateRandomBase62(32)}`;
}

/** Generate an MCP API key: prefix `AF_MCP_` + 32 base62 chars (total length 39). */
export function generateMcpKey(): string {
  return `AF_MCP_${generateRandomBase62(32)}`;
}

/** Legacy export kept for backwards compatibility. */
export function generateApiKey(): string {
  return generateIngestKey();
}
