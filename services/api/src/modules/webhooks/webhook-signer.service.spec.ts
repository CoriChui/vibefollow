/**
 * Verifies that signatures produced by WebhookSigner round-trip through a
 * verification routine cloned from `packages/sdk/src/webhooks.ts`. The SDK is
 * a separately-published package and we explicitly do NOT import from it in
 * tests — the round-trip clone here guards against the API drifting from the
 * SDK without anyone noticing until a customer's `constructEvent()` blows up.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { WebhookSigner } from './webhook-signer.service.js';

/**
 * Faithful clone of @vibefollow/sdk's Webhooks.constructEvent verification —
 * returns the parsed event if signature and tolerance check pass, throws if
 * they don't. Kept inline so this test fails loudly when the API-side and
 * SDK-side schemes drift apart for any reason.
 */
function verify(
  rawBody: string,
  signatureHeader: string,
  secret: string,
  toleranceSeconds = 300,
): Record<string, unknown> {
  const parts: Record<string, string> = {};
  for (const segment of signatureHeader.split(',')) {
    const eq = segment.indexOf('=');
    if (eq === -1) continue;
    parts[segment.slice(0, eq).trim()] = segment.slice(eq + 1).trim();
  }
  const t = Number(parts.t);
  const v1 = parts.v1;
  if (!Number.isFinite(t) || !v1) throw new Error('Malformed signature header');

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - t) > toleranceSeconds) {
    throw new Error(`Timestamp ${t} outside tolerance window of ${toleranceSeconds}s`);
  }

  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(v1, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new Error('Signature mismatch');
  }

  return JSON.parse(rawBody) as Record<string, unknown>;
}

describe('WebhookSigner', () => {
  const signer = new WebhookSigner();
  const SECRET = 'whsec_test_0123456789abcdef';
  const PAYLOAD = JSON.stringify({
    type: 'email.opened',
    id: 'evt-1',
    created: 1747400000,
    data: { draftId: 'd-1', projectId: 'p-1', externalUserId: 'u-1' },
  });

  it('produces a header in the `t=<unix>,v1=<hex>` format', () => {
    const { header, timestamp } = signer.sign(PAYLOAD, SECRET);
    expect(header).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(header.startsWith(`t=${timestamp},v1=`)).toBe(true);
  });

  it('is deterministic for fixed (payload, secret, timestamp)', () => {
    const t = 1747400000;
    const a = signer.sign(PAYLOAD, SECRET, t);
    const b = signer.sign(PAYLOAD, SECRET, t);
    expect(a.header).toBe(b.header);
    expect(a.timestamp).toBe(t);
  });

  it('produces signatures verifiable by the SDK verification logic (clone)', () => {
    const { header } = signer.sign(PAYLOAD, SECRET);
    const event = verify(PAYLOAD, header, SECRET);
    expect(event).toEqual(JSON.parse(PAYLOAD) as Record<string, unknown>);
  });

  it('verification fails when the secret is wrong', () => {
    const { header } = signer.sign(PAYLOAD, SECRET);
    expect(() => verify(PAYLOAD, header, 'whsec_wrong_key')).toThrow(/Signature mismatch/);
  });

  it('verification fails when the body is tampered after signing', () => {
    const { header } = signer.sign(PAYLOAD, SECRET);
    const tampered = PAYLOAD.replace('email.opened', 'email.clicked');
    expect(() => verify(tampered, header, SECRET)).toThrow(/Signature mismatch/);
  });

  it('verification fails when the timestamp is outside the tolerance window', () => {
    // Sign with a timestamp from 1h ago (> 300s tolerance)
    const stale = Math.floor(Date.now() / 1000) - 3600;
    const { header } = signer.sign(PAYLOAD, SECRET, stale);
    expect(() => verify(PAYLOAD, header, SECRET)).toThrow(/outside tolerance window/);
  });
});
