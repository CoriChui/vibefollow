import { randomBytes } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; // base62

export function generateApiKey(): string {
  // Generate 32 base62 chars from cryptographically random bytes.
  // Rejection sampling: only accept bytes < 248 (4 * 62 = 248), then mod 62.
  // This avoids modulo bias since 248 is evenly divisible by 62.
  const out: string[] = [];
  let buf = randomBytes(64); // pull more than needed; reject biased bytes
  let i = 0;
  while (out.length < 32) {
    if (i >= buf.length) {
      // refill — should be rare given 64 bytes for 32 chars after rejection
      buf = randomBytes(64);
      i = 0;
    }
    const b = buf[i++]!;
    if (b < 248) out.push(ALPHABET[b % 62]!);
  }
  return `sk_${out.join('')}`;
}
