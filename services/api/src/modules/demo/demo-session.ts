/**
 * Demo session token — HMAC-SHA256 signed, base64url-encoded JSON payload.
 *
 * Payload: { leadId: string, iat: number }
 * Signature covers the raw JSON bytes so any structural tampering is caught.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

interface DemoSessionPayload {
  leadId: string;
  iat: number;
}

function base64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

function base64urlDecode(s: string): Buffer {
  // Pad back to standard base64 before decoding.
  const padded = s.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded, 'base64');
}

function sign(payload: string, secret: string): string {
  return base64url(createHmac('sha256', secret).update(payload).digest());
}

/**
 * Creates a signed demo session token.
 * Format: base64url(payload) + '.' + base64url(signature)
 */
export function signDemoSession(leadId: string, secret: string): string {
  const payload: DemoSessionPayload = { leadId, iat: Date.now() };
  const payloadEncoded = base64url(Buffer.from(JSON.stringify(payload)));
  const sig = sign(payloadEncoded, secret);
  return `${payloadEncoded}.${sig}`;
}

/**
 * Verifies a demo session token.
 * Returns `{ leadId }` on success; `null` on tamper / expiry / bad format.
 */
export function verifyDemoSession(
  token: string,
  secret: string,
  maxAgeMs: number,
): { leadId: string } | null {
  if (!token || !secret) return null;

  const dotIndex = token.lastIndexOf('.');
  if (dotIndex < 1) return null;

  const payloadEncoded = token.slice(0, dotIndex);
  const sigReceived = token.slice(dotIndex + 1);

  // Constant-time comparison to prevent timing attacks.
  const sigExpected = sign(payloadEncoded, secret);
  const bufExpected = Buffer.from(sigExpected);
  const bufReceived = Buffer.from(sigReceived);
  if (bufExpected.length !== bufReceived.length) return null;
  if (!timingSafeEqual(bufExpected, bufReceived)) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(base64urlDecode(payloadEncoded).toString('utf8'));
  } catch {
    return null;
  }

  if (
    typeof payload !== 'object' ||
    payload === null ||
    typeof (payload as Record<string, unknown>)['leadId'] !== 'string' ||
    typeof (payload as Record<string, unknown>)['iat'] !== 'number'
  ) {
    return null;
  }

  const { leadId, iat } = payload as DemoSessionPayload;
  if (Date.now() - iat > maxAgeMs) return null;

  return { leadId };
}
