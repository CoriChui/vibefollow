import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock import.meta.env before importing the module under test
vi.mock('./env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

// Dynamically import after mocks
const { submitUnsubscribe } = await import('./unsubscribe-client');

const API = 'http://localhost:4730/api';

function makeOkResponse(data: unknown) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeErrorResponse(errors: Array<{ code: string; message: string }>, status = 400) {
  return new Response(JSON.stringify({ errors }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('unsubscribe-client', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('submitUnsubscribe()', () => {
    it('POSTs to /api/unsubscribe/:token', async () => {
      fetchMock.mockResolvedValueOnce(
        makeOkResponse({ ok: true, suppressed: true, email: 'user@example.com' }),
      );
      await submitUnsubscribe('my-token');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${API}/unsubscribe/my-token`);
      expect(init.method).toBe('POST');
    });

    it('does NOT include an Authorization header', async () => {
      fetchMock.mockResolvedValueOnce(
        makeOkResponse({ ok: true, suppressed: true, email: 'user@example.com' }),
      );
      await submitUnsubscribe('my-token');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = (init.headers ?? {}) as Record<string, string>;
      expect(headers['Authorization']).toBeUndefined();
    });

    it('returns { ok, suppressed, email } on success', async () => {
      const payload = { ok: true, suppressed: true, email: 'user@example.com' };
      fetchMock.mockResolvedValueOnce(makeOkResponse(payload));
      const result = await submitUnsubscribe('my-token');

      expect(result).toEqual(payload);
    });

    it('throws with API error message on 4xx error envelope', async () => {
      fetchMock.mockResolvedValueOnce(
        makeErrorResponse(
          [{ code: 'unsubscribe_token_invalid', message: 'Token has expired' }],
          400,
        ),
      );
      await expect(submitUnsubscribe('bad-token')).rejects.toThrow('Token has expired');
    });

    it('throws HTTP status string when response body is not parseable JSON', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response('not json', { status: 500, headers: { 'Content-Type': 'text/plain' } }),
      );
      await expect(submitUnsubscribe('my-token')).rejects.toThrow('HTTP 500');
    });

    it('throws HTTP status string when non-OK response has no errors array', async () => {
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
      await expect(submitUnsubscribe('my-token')).rejects.toThrow('HTTP 503');
    });
  });
});
