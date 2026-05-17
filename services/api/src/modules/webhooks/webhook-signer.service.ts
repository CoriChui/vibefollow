/**
 * WebhookSigner — produces the `X-Vibefollow-Signature` header value for a
 * given payload + secret.
 *
 * Scheme (Stripe-compatible):
 *   header := `t=<unix_seconds>,v1=<hex_hmac>`
 *   v1     := hex(HMAC-SHA256(`${t}.${rawBody}`, secret))
 *
 * The customer SDK (`packages/sdk/src/webhooks.ts::Webhooks.constructEvent()`)
 * recomputes the same HMAC and compares with `timingSafeEqual` plus a ±5min
 * tolerance window. Keep both sides in lock-step — any divergence here surfaces
 * as a `WebhookSignatureError` on the customer's side with no easy debug path.
 */

import { Injectable } from '@nestjs/common';
import { createHmac } from 'node:crypto';

export interface SignResult {
  /** Full header value: `t=<unix>,v1=<hex>`. Drop into X-Vibefollow-Signature. */
  header: string;
  /** Unix seconds embedded in the header — exposed for logging + replay-window tests. */
  timestamp: number;
}

@Injectable()
export class WebhookSigner {
  /**
   * Signs `payload` (the EXACT JSON bytes the worker will POST) with `secret`.
   * If `timestamp` is omitted, uses the current unix-seconds clock — keep this
   * implicit at call sites; the param exists primarily for deterministic tests
   * and the customer's re-verification cross-check.
   */
  sign(payload: string, secret: string, timestamp?: number): SignResult {
    const t = timestamp ?? Math.floor(Date.now() / 1000);
    const v1 = createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex');
    return { header: `t=${t},v1=${v1}`, timestamp: t };
  }
}
