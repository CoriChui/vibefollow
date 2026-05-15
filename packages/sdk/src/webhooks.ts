import { createHmac, timingSafeEqual } from 'node:crypto';
import { WebhookSignatureError } from './errors.js';
import type { WebhookEvent } from './types.js';

/** Default tolerance window for replay protection — matches Stripe's default of ±5 minutes. */
const DEFAULT_TOLERANCE_SECONDS = 300;

/**
 * Webhook verification helper. Implements a Stripe-compatible signature
 * scheme: `X-VibeFollow-Signature: t=<unix_seconds>,v1=<hex_hmac>`. The
 * HMAC is SHA-256 of `"<t>.<rawBody>"` keyed by the project's webhook
 * secret.
 *
 * Customers MUST pass the raw HTTP body (string or Buffer) — not the
 * parsed JSON — because the signature is computed over the exact bytes
 * the server sent.
 */
export class Webhooks {
  constructEvent(
    rawBody: string | Buffer,
    signatureHeader: string | undefined | null,
    secret: string,
    options: { toleranceSeconds?: number } = {},
  ): WebhookEvent {
    if (!signatureHeader) {
      throw new WebhookSignatureError('Missing signature header');
    }
    if (!secret) {
      throw new WebhookSignatureError('Missing webhook secret');
    }

    const { timestamp, v1 } = parseSignatureHeader(signatureHeader);
    const tolerance = options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
    const nowSec = Math.floor(Date.now() / 1000);

    if (Math.abs(nowSec - timestamp) > tolerance) {
      throw new WebhookSignatureError(
        `Timestamp ${timestamp} outside tolerance window of ${tolerance}s`,
      );
    }

    const bodyString = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
    const expected = createHmac('sha256', secret)
      .update(`${timestamp}.${bodyString}`)
      .digest('hex');

    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(v1, 'hex');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new WebhookSignatureError('Signature mismatch');
    }

    return JSON.parse(bodyString) as WebhookEvent;
  }
}

function parseSignatureHeader(header: string): { timestamp: number; v1: string } {
  const parts: Record<string, string> = {};
  for (const segment of header.split(',')) {
    const trimmed = segment.trim();
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    parts[key] = value;
  }
  const t = Number(parts.t);
  const v1 = parts.v1;
  if (!Number.isFinite(t) || !v1) {
    throw new WebhookSignatureError(`Malformed signature header: ${header}`);
  }
  return { timestamp: t, v1 };
}
