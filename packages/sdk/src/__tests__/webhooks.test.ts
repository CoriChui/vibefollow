import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import { Webhooks } from '../webhooks.js';
import { WebhookSignatureError } from '../errors.js';

const SECRET = 'whsec_test_super_secret';

function sign(rawBody: string, secret: string, t: number): string {
  const sig = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return `t=${t},v1=${sig}`;
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

describe('Webhooks.constructEvent', () => {
  const webhooks = new Webhooks();

  it('returns the parsed event on a valid signature', () => {
    const payload = {
      type: 'email.opened',
      id: 'evt_1',
      created: nowSec(),
      data: {
        draftId: 'drf_1',
        projectId: 'prj_1',
        externalUserId: 'usr_1',
        messageId: 'msg_1',
        openedAt: '2026-05-15T14:00:00.000Z',
      },
    };
    const raw = JSON.stringify(payload);
    const t = nowSec();
    const event = webhooks.constructEvent(raw, sign(raw, SECRET, t), SECRET);
    expect(event.type).toBe('email.opened');
    if (event.type === 'email.opened') {
      expect(event.data.draftId).toBe('drf_1');
    }
  });

  it('accepts a Buffer raw body', () => {
    const raw = JSON.stringify({
      type: 'email.opened',
      id: 'evt_1',
      created: nowSec(),
      data: {
        draftId: 'd',
        projectId: 'p',
        externalUserId: 'u',
        messageId: 'm',
        openedAt: 'x',
      },
    });
    const t = nowSec();
    const event = webhooks.constructEvent(Buffer.from(raw, 'utf8'), sign(raw, SECRET, t), SECRET);
    expect(event.type).toBe('email.opened');
  });

  it('throws WebhookSignatureError when the signature header is missing', () => {
    expect(() => webhooks.constructEvent('{}', undefined, SECRET)).toThrow(WebhookSignatureError);
  });

  it('throws WebhookSignatureError when the secret is empty', () => {
    const t = nowSec();
    expect(() => webhooks.constructEvent('{}', sign('{}', SECRET, t), '')).toThrow(
      WebhookSignatureError,
    );
  });

  it('rejects a malformed signature header (missing v1)', () => {
    const t = nowSec();
    expect(() => webhooks.constructEvent('{}', `t=${t}`, SECRET)).toThrow(WebhookSignatureError);
  });

  it('rejects a signature header with non-numeric timestamp', () => {
    expect(() => webhooks.constructEvent('{}', 't=abc,v1=deadbeef', SECRET)).toThrow(
      WebhookSignatureError,
    );
  });

  it('rejects a stale timestamp outside the default tolerance window', () => {
    const raw = '{"type":"email.opened"}';
    const t = nowSec() - 600; // 10 minutes old, default tolerance is 5 minutes
    expect(() => webhooks.constructEvent(raw, sign(raw, SECRET, t), SECRET)).toThrow(
      /tolerance window/,
    );
  });

  it('rejects a future timestamp outside the default tolerance window', () => {
    const raw = '{"type":"email.opened"}';
    const t = nowSec() + 600;
    expect(() => webhooks.constructEvent(raw, sign(raw, SECRET, t), SECRET)).toThrow(
      WebhookSignatureError,
    );
  });

  it('respects a custom toleranceSeconds option', () => {
    const raw = '{"type":"email.opened","id":"e","created":0,"data":{}}';
    const t = nowSec() - 1000;
    expect(() =>
      webhooks.constructEvent(raw, sign(raw, SECRET, t), SECRET, { toleranceSeconds: 2000 }),
    ).not.toThrow();
  });

  it('rejects a modified body (signature mismatch)', () => {
    const raw = '{"type":"email.opened","id":"orig"}';
    const t = nowSec();
    const sig = sign(raw, SECRET, t);
    const tampered = '{"type":"email.opened","id":"tampered"}';
    expect(() => webhooks.constructEvent(tampered, sig, SECRET)).toThrow(/Signature mismatch/);
  });

  it('rejects a signature signed with a different secret', () => {
    const raw = '{"type":"email.opened","id":"x"}';
    const t = nowSec();
    const sig = sign(raw, 'wrong_secret', t);
    expect(() => webhooks.constructEvent(raw, sig, SECRET)).toThrow(WebhookSignatureError);
  });

  it('tolerates extra whitespace in the signature header', () => {
    const raw = JSON.stringify({
      type: 'email.opened',
      id: 'evt_1',
      created: nowSec(),
      data: {
        draftId: 'd',
        projectId: 'p',
        externalUserId: 'u',
        messageId: 'm',
        openedAt: 'x',
      },
    });
    const t = nowSec();
    const sig = createHmac('sha256', SECRET).update(`${t}.${raw}`).digest('hex');
    const header = `  t=${t} ,  v1=${sig}  `;
    const event = webhooks.constructEvent(raw, header, SECRET);
    expect(event.type).toBe('email.opened');
  });
});
