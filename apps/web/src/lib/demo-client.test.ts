import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { startDemo, describeDemo, generateDemo, DemoApiError, ensureProtocol } from './demo-client';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeSseBody(frames: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const frame of frames) {
        controller.enqueue(encoder.encode(frame));
      }
      controller.close();
    },
  });
}

function sseFrame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

// ---------------------------------------------------------------------------
// startDemo
// ---------------------------------------------------------------------------

describe('startDemo', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('posts to /demo/start with email, productUrl, and optional utm', async () => {
    const responseData = {
      demoSessionId: 'sess-1',
      needsDescription: false,
      productContext: {
        productName: 'Acme SaaS',
        oneLiner: 'Close deals faster',
        audience: 'Sales teams',
        keyActions: ['signed_up', 'invited_team'],
        domain: 'acme.io',
      },
      events: [
        { key: 'signed_up', label: 'Signed up', triggerRule: 'welcome' },
        { key: 'upgraded', label: 'Upgraded', triggerRule: 'upsell' },
      ],
    };

    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: responseData }),
    } as Response);

    const result = await startDemo({
      email: 'user@example.com',
      productUrl: 'https://acme.io',
      utm: { utm_source: 'tweet' },
    });

    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/demo\/start$/);
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      email: 'user@example.com',
      productUrl: 'https://acme.io',
      utm: { utm_source: 'tweet' },
    });

    expect(result).toMatchObject({ demoSessionId: 'sess-1', needsDescription: false });
    if (!result.needsDescription) {
      expect(result.events).toHaveLength(2);
      expect(result.productContext.productName).toBe('Acme SaaS');
    }
  });

  it('returns needsDescription:true branch', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: { demoSessionId: 'sess-2', needsDescription: true } }),
    } as Response);

    const result = await startDemo({ email: 'a@b.com', productUrl: 'https://unknown.io' });
    expect(result.needsDescription).toBe(true);
    expect(result.demoSessionId).toBe('sess-2');
  });

  it('sends no email or name keys when only productUrl is provided', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: { demoSessionId: 'sess-3', needsDescription: true } }),
    } as Response);

    await startDemo({ productUrl: 'https://acme.io' });

    const [, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).not.toHaveProperty('email');
    expect(body).not.toHaveProperty('name');
    expect(body).toHaveProperty('productUrl', 'https://acme.io');
  });

  it('sends email and name when both are provided', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: { demoSessionId: 'sess-4', needsDescription: true } }),
    } as Response);

    await startDemo({ productUrl: 'https://acme.io', email: 'alex@acme.io', name: 'Alex Smith' });

    const [, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toHaveProperty('email', 'alex@acme.io');
    expect(body).toHaveProperty('name', 'Alex Smith');
    expect(body).toHaveProperty('productUrl', 'https://acme.io');
  });

  it('throws DemoApiError with friendly 429 message on rate limit', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => null,
    } as unknown as Response);

    const err = await startDemo({ email: 'a@b.com', productUrl: 'https://x.com' }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(DemoApiError);
    expect((err as DemoApiError).message).toMatch(/too many requests/i);
  });

  it('uses the errors[0].message from error envelope when present', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ errors: [{ code: 'BAD_URL', message: 'Invalid product URL' }] }),
    } as unknown as Response);

    await expect(startDemo({ email: 'a@b.com', productUrl: 'bad' })).rejects.toThrow(
      'Invalid product URL',
    );
  });
});

// ---------------------------------------------------------------------------
// describeDemo
// ---------------------------------------------------------------------------

describe('describeDemo', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('posts to /demo/describe and returns productContext + events', async () => {
    const responseData = {
      needsDescription: false,
      productContext: {
        productName: 'Acme',
        oneLiner: 'Better sales',
        audience: 'SMBs',
        keyActions: ['created_deal'],
        domain: 'acme.io',
      },
      events: [{ key: 'trial_started', label: 'Trial started', triggerRule: 'trial_start' }],
    };

    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: responseData }),
    } as Response);

    const result = await describeDemo({
      demoSessionId: 'sess-1',
      productUrl: 'https://acme.io',
      description: 'A CRM for small teams.',
    });

    expect(result.needsDescription).toBe(false);
    expect(result.productContext.productName).toBe('Acme');
    expect(result.events).toHaveLength(1);

    const [url, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/demo\/describe$/);
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.demoSessionId).toBe('sess-1');
    expect(body.description).toBe('A CRM for small teams.');
  });
});

// ---------------------------------------------------------------------------
// generateDemo (SSE)
// ---------------------------------------------------------------------------

describe('generateDemo', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const args = {
    demoSessionId: 'sess-1',
    event: { key: 'trial_started', label: 'Trial started', triggerRule: 'trial_start' },
    productContext: {
      productName: 'Acme',
      oneLiner: 'Better sales',
      audience: 'SMBs',
      keyActions: ['created_deal'],
      domain: 'acme.io',
    },
  };

  it('parses email → insights → done in order', async () => {
    const emailPayload = {
      subject: 'Welcome to Acme!',
      bodyHtml: '<p>Hi!</p>',
      bodyText: 'Hi!',
      ctaLabel: 'Get started',
      ctaUrl: 'https://acme.io/start',
      reasoning:
        'Signed up, opened the welcome, then went quiet — a nudge fits an evaluating founder.',
    };
    const insightsPayload = {
      sendDay: { day: 'Tuesday', copy: 'Best open rates mid-week.' },
      estimate: { openRatePct: 42, ctaRatePct: 12, basis: 'SaaS median' },
    };

    const body = makeSseBody([
      sseFrame('email', emailPayload),
      sseFrame('insights', insightsPayload),
      sseFrame('done', {}),
    ]);

    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      body,
    } as unknown as Response);

    const order: string[] = [];
    const onEmail = vi.fn((_email: { reasoning?: string }) => {
      order.push('email');
    });
    const onInsights = vi.fn(() => {
      order.push('insights');
    });
    const onDone = vi.fn(() => {
      order.push('done');
    });
    const onError = vi.fn();

    generateDemo(args, { onEmail, onInsights, onDone, onError });

    // Wait for async SSE processing
    await vi.waitFor(() => {
      expect(onDone).toHaveBeenCalledOnce();
    });

    expect(onError).not.toHaveBeenCalled();
    expect(order).toEqual(['email', 'insights', 'done']);
    expect(onEmail).toHaveBeenCalledWith(emailPayload);
    // reasoning is parsed off the email event and surfaced on the DemoEmail.
    expect(onEmail.mock.calls[0][0].reasoning).toBe(emailPayload.reasoning);
    expect(onInsights).toHaveBeenCalledWith(insightsPayload);
  });

  it('calls onError and stops when receiving an error event', async () => {
    const body = makeSseBody([sseFrame('error', { message: 'LLM quota exceeded' })]);

    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      body,
    } as unknown as Response);

    const onError = vi.fn();
    const onDone = vi.fn();

    generateDemo(args, { onEmail: vi.fn(), onInsights: vi.fn(), onDone, onError });

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledOnce();
    });

    expect(onError).toHaveBeenCalledWith('LLM quota exceeded');
    expect(onDone).not.toHaveBeenCalled();
  });

  it('calls onError with friendly message on HTTP 429', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 429,
      json: async () => null,
    } as unknown as Response);

    const onError = vi.fn();
    generateDemo(args, { onEmail: vi.fn(), onInsights: vi.fn(), onDone: vi.fn(), onError });

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledOnce();
    });
    expect(onError.mock.calls[0][0]).toMatch(/too many requests/i);
  });

  it('calls onError with friendly message on HTTP 502', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 502,
      json: async () => null,
    } as unknown as Response);

    const onError = vi.fn();
    generateDemo(args, { onEmail: vi.fn(), onInsights: vi.fn(), onDone: vi.fn(), onError });

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledOnce();
    });
    expect(onError.mock.calls[0][0]).toMatch(/temporarily unavailable/i);
  });

  it('returns an AbortController that cancels the fetch', async () => {
    // Never resolves
    global.fetch = vi.fn().mockReturnValueOnce(new Promise(() => {}));

    const onError = vi.fn();
    const ac = generateDemo(args, {
      onEmail: vi.fn(),
      onInsights: vi.fn(),
      onDone: vi.fn(),
      onError,
    });

    expect(ac).toBeInstanceOf(AbortController);
    ac.abort();
    // After abort, onError should not have been called (AbortError is swallowed)
    await new Promise((r) => setTimeout(r, 10));
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('ensureProtocol + bare-domain normalization', () => {
  afterEach(() => vi.restoreAllMocks());

  it('prepends https:// to a bare domain and leaves absolute urls untouched', () => {
    expect(ensureProtocol('vibereception.com')).toBe('https://vibereception.com');
    expect(ensureProtocol('  acme.io ')).toBe('https://acme.io');
    expect(ensureProtocol('https://acme.io')).toBe('https://acme.io');
    expect(ensureProtocol('http://acme.io')).toBe('http://acme.io');
  });

  it('startDemo sends a normalized https:// productUrl when the user typed a bare domain', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: { demoSessionId: 's', needsDescription: true } }),
    });
    await startDemo({ email: 'a@b.com', productUrl: 'vibereception.com' });
    const [, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { productUrl: string };
    expect(body.productUrl).toBe('https://vibereception.com');
  });
});
