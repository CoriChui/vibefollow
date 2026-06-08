import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── localStorage shim ─────────────────────────────────────────────────────────
const _store: Record<string, string> = { 'arm.token': 'test-jwt' };
const _localStorageMock = {
  getItem: (key: string): string | null => _store[key] ?? null,
  setItem: (key: string, value: string): void => {
    _store[key] = value;
  },
  removeItem: (key: string): void => {
    delete _store[key];
  },
  clear: (): void => {
    for (const k of Object.keys(_store)) delete _store[k];
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _localStorageMock,
  writable: true,
  configurable: true,
});

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const { connectStripe, getStripeConnection, disconnectStripe, startStripeBackfill } =
  await import('./stripe-connection-client');

function makeOkResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeErrorResponse(message: string, status = 400): Response {
  return new Response(JSON.stringify({ errors: [{ code: 'err', message }] }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('stripe-connection-client', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    _store['arm.token'] = 'test-jwt';
  });

  describe('connectStripe', () => {
    it('POSTs the restricted key and returns stripeAccountId + status', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(makeOkResponse({ stripeAccountId: 'acct_123', status: 'active' }));

      const result = await connectStripe('proj-1', 'rk_live_abc');

      expect(fetchSpy).toHaveBeenCalledOnce();
      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('http://localhost:4730/api/projects/proj-1/stripe-connection');
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body as string)).toEqual({ restrictedKey: 'rk_live_abc' });
      expect(result).toEqual({ stripeAccountId: 'acct_123', status: 'active' });
    });

    it('includes Authorization header when token is set', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(makeOkResponse({ stripeAccountId: 'acct_123', status: 'active' }));

      await connectStripe('proj-1', 'rk_live_abc');

      const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer test-jwt');
    });

    it('throws with the backend error message on failure', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        makeErrorResponse('Invalid Stripe restricted key.', 400),
      );

      await expect(connectStripe('proj-1', 'bad-key')).rejects.toThrow(
        'Invalid Stripe restricted key.',
      );
    });

    it('falls back to HTTP status on non-JSON error', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response('Internal Server Error', { status: 500 }),
      );

      await expect(connectStripe('proj-1', 'rk_live_abc')).rejects.toThrow('HTTP 500');
    });
  });

  describe('getStripeConnection', () => {
    it('returns connected status with stripeAccountId', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        makeOkResponse({
          connected: true,
          stripeAccountId: 'acct_123',
          lastBackfillAt: '2026-01-01T00:00:00Z',
          status: 'active',
        }),
      );

      const result = await getStripeConnection('proj-1');

      expect(result).toEqual({
        connected: true,
        stripeAccountId: 'acct_123',
        lastBackfillAt: '2026-01-01T00:00:00Z',
        status: 'active',
      });
    });

    it('returns not-connected shape when no Stripe connection exists', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(makeOkResponse({ connected: false }));

      const result = await getStripeConnection('proj-1');

      expect(result).toEqual({ connected: false });
    });

    it('GETs the correct URL', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(makeOkResponse({ connected: false }));

      await getStripeConnection('proj-1');

      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('http://localhost:4730/api/projects/proj-1/stripe-connection');
      expect((init as RequestInit & { method?: string }).method ?? 'GET').toBe('GET');
    });
  });

  describe('disconnectStripe', () => {
    it('DELETEs the connection and resolves without error on 204', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));

      await expect(disconnectStripe('proj-1')).resolves.toBeUndefined();
    });

    it('sends DELETE to the correct URL', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response(null, { status: 204 }));

      await disconnectStripe('proj-1');

      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('http://localhost:4730/api/projects/proj-1/stripe-connection');
      expect(init.method).toBe('DELETE');
    });

    it('throws on non-204 error', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(makeErrorResponse('Not found', 404));

      await expect(disconnectStripe('proj-1')).rejects.toThrow('Not found');
    });
  });

  describe('startStripeBackfill', () => {
    it('POSTs to the backfill endpoint and returns jobId + status', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(makeOkResponse({ jobId: 'job-abc', status: 'queued' }));

      const result = await startStripeBackfill('proj-1');

      expect(fetchSpy).toHaveBeenCalledOnce();
      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('http://localhost:4730/api/projects/proj-1/stripe-import/backfill');
      expect(init.method).toBe('POST');
      expect(result).toEqual({ jobId: 'job-abc', status: 'queued' });
    });

    it('includes backfillMonths in the request body when provided', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(makeOkResponse({ jobId: 'job-abc', status: 'queued' }));

      await startStripeBackfill('proj-1', 6);

      const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(JSON.parse(init.body as string)).toEqual({ backfillMonths: 6 });
    });

    it('sends an empty payload when backfillMonths is undefined (all time)', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(makeOkResponse({ jobId: 'job-abc', status: 'queued' }));

      await startStripeBackfill('proj-1');

      const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(JSON.parse(init.body as string)).toEqual({});
    });

    it('sends backfillMonths: null to signal explicit all-time override', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(makeOkResponse({ jobId: 'job-abc', status: 'queued' }));

      await startStripeBackfill('proj-1', null);

      const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(JSON.parse(init.body as string)).toEqual({ backfillMonths: null });
    });

    it('throws with the backend error message on failure', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        makeErrorResponse('stripe_not_connected', 400),
      );

      await expect(startStripeBackfill('proj-1')).rejects.toThrow('stripe_not_connected');
    });
  });
});
