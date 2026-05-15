/**
 * HttpClient — auth, telemetry, idempotency, retries, error mapping.
 *
 * Retry timing is real (not faked) to keep the test simple, but each retried
 * status uses default `maxRetries = 2` so total test wall-time stays under
 * ~1s thanks to the small first backoff (200ms + jitter).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { VibeFollow } from '../index.js';
import {
  AuthError,
  NetworkError,
  RateLimitError,
  ServerError,
  ValidationError,
} from '../errors.js';
import { SDK_VERSION } from '../version.js';

function okResponse(body: unknown = { ok: true }, status = 202): Response {
  return new Response(JSON.stringify(body), { status });
}

function errResponse(status: number, body: unknown, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

function headersOf(fetchMock: ReturnType<typeof vi.fn>, callIndex = 0): Record<string, string> {
  const call = fetchMock.mock.calls[callIndex] as [string, RequestInit];
  return call[1].headers as Record<string, string>;
}

describe('HttpClient', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
  });

  // ── Happy path ─────────────────────────────────────────────────────────────

  it('returns parsed JSON on 2xx', async () => {
    fetchMock.mockResolvedValueOnce(okResponse({ ok: true }, 200));
    const vf = new VibeFollow({ apiKey: 'k', fetchImpl: fetchMock });
    await expect(vf.events.track('hello', 'u_1')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('handles 202 with empty body without throwing JSON parse error', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 202 }));
    const vf = new VibeFollow({ apiKey: 'k', fetchImpl: fetchMock });
    await expect(vf.events.track('hello', 'u_1')).resolves.toBeUndefined();
  });

  // ── Telemetry headers ─────────────────────────────────────────────────────

  it('attaches Authorization, Content-Type, User-Agent, and Idempotency-Key headers', async () => {
    fetchMock.mockResolvedValueOnce(okResponse());
    const vf = new VibeFollow({ apiKey: 'sk_test_abc', fetchImpl: fetchMock });
    await vf.events.track('hello', 'u_1');
    const h = headersOf(fetchMock);
    expect(h['Authorization']).toBe('Bearer sk_test_abc');
    expect(h['Content-Type']).toBe('application/json');
    expect(h['User-Agent']).toBe(`vibefollow-sdk/${SDK_VERSION}`);
    expect(h['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it('auto-generates a unique Idempotency-Key per request', async () => {
    // mockImplementation gives a fresh Response per call — the body stream is
    // consumed on read, so reusing one instance across calls throws.
    fetchMock.mockImplementation(() => Promise.resolve(okResponse()));
    const vf = new VibeFollow({ apiKey: 'k', fetchImpl: fetchMock });
    await vf.events.track('a', 'u_1');
    await vf.events.track('b', 'u_1');
    const first = headersOf(fetchMock, 0)['Idempotency-Key'];
    const second = headersOf(fetchMock, 1)['Idempotency-Key'];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(first).not.toBe(second);
  });

  // ── Error mapping ─────────────────────────────────────────────────────────

  it('throws AuthError on 401 immediately (no retry)', async () => {
    fetchMock.mockResolvedValue(
      errResponse(401, { errors: [{ code: 'unauthenticated', message: 'bad key' }] }),
    );
    const vf = new VibeFollow({ apiKey: 'k', fetchImpl: fetchMock, maxRetries: 2 });
    await expect(vf.events.track('hello', 'u_1')).rejects.toBeInstanceOf(AuthError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('throws ValidationError with field on 422', async () => {
    fetchMock.mockResolvedValue(
      errResponse(422, {
        errors: [{ code: 'invalid', message: 'name required', field: 'name' }],
      }),
    );
    const vf = new VibeFollow({ apiKey: 'k', fetchImpl: fetchMock, maxRetries: 2 });
    try {
      await vf.events.track('hello', 'u_1');
      expect.fail('expected throw');
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationError);
      expect((err as ValidationError).field).toBe('name');
      expect((err as ValidationError).message).toBe('name required');
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('throws generic VibeFollowError on non-JSON 5xx after retries exhausted', async () => {
    fetchMock.mockResolvedValue(new Response('Internal Server Error', { status: 500 }));
    const vf = new VibeFollow({ apiKey: 'k', fetchImpl: fetchMock, maxRetries: 0 });
    await expect(vf.events.track('hello', 'u_1')).rejects.toThrow('HTTP 500');
  });

  // ── Retries ───────────────────────────────────────────────────────────────

  it('retries a single 503 then returns success', async () => {
    fetchMock
      .mockResolvedValueOnce(errResponse(503, {}))
      .mockResolvedValueOnce(okResponse({ ok: true }, 200));
    const vf = new VibeFollow({ apiKey: 'k', fetchImpl: fetchMock, maxRetries: 2 });
    await expect(vf.events.track('hello', 'u_1')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('exhausts retries on persistent 5xx and throws ServerError', async () => {
    // Use mockImplementation so each retry gets a fresh Response (body
    // streams are single-read).
    fetchMock.mockImplementation(() =>
      Promise.resolve(errResponse(500, { errors: [{ code: 'oops', message: 'boom' }] })),
    );
    const vf = new VibeFollow({ apiKey: 'k', fetchImpl: fetchMock, maxRetries: 1 });
    await expect(vf.events.track('hello', 'u_1')).rejects.toBeInstanceOf(ServerError);
    expect(fetchMock).toHaveBeenCalledTimes(2); // 1 initial + 1 retry
  });

  it('honors Retry-After header on 429 and surfaces RateLimitError when retries exhausted', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        errResponse(
          429,
          { errors: [{ code: 'rate_limited', message: 'slow' }] },
          { 'retry-after': '0' },
        ),
      ),
    );
    const vf = new VibeFollow({ apiKey: 'k', fetchImpl: fetchMock, maxRetries: 1 });
    try {
      await vf.events.track('hello', 'u_1');
      expect.fail('expected throw');
    } catch (err) {
      expect(err).toBeInstanceOf(RateLimitError);
      // retry-after=0 → parsed as 0, then defaulted to 1s → 1000ms
      expect((err as RateLimitError).retryAfterMs).toBe(1000);
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('throws NetworkError when fetch rejects (no DNS, refused, etc.)', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    const vf = new VibeFollow({ apiKey: 'k', fetchImpl: fetchMock, maxRetries: 0 });
    await expect(vf.events.track('hello', 'u_1')).rejects.toBeInstanceOf(NetworkError);
  });

  it('throws NetworkError when AbortController fires due to timeout', async () => {
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          const signal = init.signal as AbortSignal;
          signal.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'));
          });
        }),
    );
    const vf = new VibeFollow({
      apiKey: 'k',
      fetchImpl: fetchMock,
      timeoutMs: 25,
      maxRetries: 0,
    });
    await expect(vf.events.track('hello', 'u_1')).rejects.toBeInstanceOf(NetworkError);
  });

  // ── Base URL handling ─────────────────────────────────────────────────────

  it('strips a trailing slash on baseUrl so paths concatenate cleanly', async () => {
    fetchMock.mockResolvedValueOnce(okResponse());
    const vf = new VibeFollow({
      apiKey: 'k',
      baseUrl: 'https://api.example.com/',
      fetchImpl: fetchMock,
    });
    await vf.events.track('hello', 'u_1');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.com/api/v1/events',
      expect.any(Object),
    );
  });
});
