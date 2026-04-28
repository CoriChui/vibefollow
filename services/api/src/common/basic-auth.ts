/**
 * Constant-time HTTP Basic-auth verifier.
 *
 * Extracted from the deliverability webhook controller so it can be shared
 * by both the deliverability and inbound-reply webhook controllers without
 * duplication.
 */

import { timingSafeEqual } from 'crypto';

function toBuffer(value: string): Buffer {
  return Buffer.from(value, 'utf8');
}

/**
 * Verifies an HTTP Authorization header against the expected Basic-auth
 * credentials using constant-time comparison (timingSafeEqual) to prevent
 * timing-attack credential enumeration.
 *
 * Returns `true` only when both user and password match exactly.
 * Returns `false` on any malformed or mismatched input.
 */
export function verifyBasicAuth(
  authHeader: string | undefined,
  expectedUser: string,
  expectedPass: string,
): boolean {
  if (!authHeader || !authHeader.startsWith('Basic ')) return false;
  const encoded = authHeader.slice('Basic '.length);
  let decoded: string;
  try {
    decoded = Buffer.from(encoded, 'base64').toString('utf8');
  } catch {
    return false;
  }
  const colonIdx = decoded.indexOf(':');
  if (colonIdx === -1) return false;
  const user = decoded.slice(0, colonIdx);
  const pass = decoded.slice(colonIdx + 1);

  const userBuf = toBuffer(user);
  const expectedUserBuf = toBuffer(expectedUser);
  const passBuf = toBuffer(pass);
  const expectedPassBuf = toBuffer(expectedPass);

  // Pad to same length — timingSafeEqual requires equal-length buffers.
  const maxUserLen = Math.max(userBuf.length, expectedUserBuf.length);
  const maxPassLen = Math.max(passBuf.length, expectedPassBuf.length);

  const u1 = Buffer.concat([userBuf], maxUserLen);
  const u2 = Buffer.concat([expectedUserBuf], maxUserLen);
  const p1 = Buffer.concat([passBuf], maxPassLen);
  const p2 = Buffer.concat([expectedPassBuf], maxPassLen);

  // Use & (bitwise AND), not && (short-circuit), to avoid timing leakage.
  return timingSafeEqual(u1, u2) && timingSafeEqual(p1, p2);
}
