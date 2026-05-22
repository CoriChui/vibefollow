/**
 * Bulk-endpoint SDK tests: identifyBulk, events.bulk, and the chunk() helper.
 *
 * The HTTP layer is mocked via `fetchImpl` injection so we can assert on
 * the URL, body shape, and method without spinning up a server.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { VibeFollow, chunk, BULK_INGEST_MAX_RECORDS } from '../index.js';
import type { BulkIngestResponse } from '../index.js';

function makeFetchOk(body: BulkIngestResponse): typeof fetch {
  return vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify(body), { status: 200 })) as typeof fetch;
}

function calledUrl(fetchMock: ReturnType<typeof vi.fn>): string {
  return (fetchMock.mock.calls[0] as [string, RequestInit])[0];
}

function parsedBody(fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown> {
  const call = fetchMock.mock.calls[0] as [string, RequestInit];
  return JSON.parse(call[1].body as string) as Record<string, unknown>;
}

describe('users.identifyBulk', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let vf: VibeFollow;

  beforeEach(() => {
    fetchMock = makeFetchOk({
      data: { accepted: 2, rejected: 0, errors: [] },
      meta: { received: 2 },
    }) as ReturnType<typeof vi.fn>;
    vf = new VibeFollow({
      apiKey: 'test_key',
      baseUrl: 'https://api.example.com',
      fetchImpl: fetchMock as typeof fetch,
    });
  });

  it('POSTs to /api/v1/users/bulk with { users: [...] }', async () => {
    const result = await vf.users.identifyBulk([
      { external_user_id: 'u1', email: 'a@b.com' },
      { external_user_id: 'u2', email: 'b@b.com' },
    ]);
    expect(calledUrl(fetchMock)).toBe('https://api.example.com/api/v1/users/bulk');
    const body = parsedBody(fetchMock);
    expect(body.users as unknown[]).toHaveLength(2);
    expect(result.data.accepted).toBe(2);
    expect(result.meta.received).toBe(2);
  });

  it('short-circuits the network call when records is empty', async () => {
    const result = await vf.users.identifyBulk([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: { accepted: 0, rejected: 0, errors: [] },
      meta: { received: 0 },
    });
  });

  it('throws RangeError when records exceeds BULK_INGEST_MAX_RECORDS', async () => {
    const tooMany = Array.from({ length: BULK_INGEST_MAX_RECORDS + 1 }, (_, i) => ({
      external_user_id: `u${i}`,
    }));
    await expect(vf.users.identifyBulk(tooMany)).rejects.toBeInstanceOf(RangeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('passes per-record errors through to the caller', async () => {
    fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            accepted: 1,
            rejected: 1,
            errors: [{ index: 1, code: 'validation', message: 'Invalid email', field: 'email' }],
          },
          meta: { received: 2 },
        }),
        { status: 200 },
      ),
    );
    vf = new VibeFollow({
      apiKey: 'k',
      baseUrl: 'https://x',
      fetchImpl: fetchMock as typeof fetch,
    });
    const result = await vf.users.identifyBulk([
      { external_user_id: 'u1', email: 'a@b.com' },
      { external_user_id: 'u2', email: 'bad' },
    ]);
    expect(result.data.errors).toHaveLength(1);
    expect(result.data.errors[0].index).toBe(1);
    expect(result.data.errors[0].field).toBe('email');
  });
});

describe('events.bulk', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let vf: VibeFollow;

  beforeEach(() => {
    fetchMock = makeFetchOk({
      data: { accepted: 2, rejected: 0, errors: [] },
      meta: { received: 2 },
    }) as ReturnType<typeof vi.fn>;
    vf = new VibeFollow({
      apiKey: 'test_key',
      baseUrl: 'https://api.example.com',
      fetchImpl: fetchMock as typeof fetch,
    });
  });

  it('POSTs to /api/v1/events/bulk with { events: [...] }', async () => {
    await vf.events.bulk([
      { external_user_id: 'u1', name: 'feature_used' },
      { external_user_id: 'u2', name: 'trial_started' },
    ]);
    expect(calledUrl(fetchMock)).toBe('https://api.example.com/api/v1/events/bulk');
    const body = parsedBody(fetchMock);
    expect(body.events as unknown[]).toHaveLength(2);
  });

  it('short-circuits when records is empty', async () => {
    const result = await vf.events.bulk([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.meta.received).toBe(0);
  });

  it('throws RangeError when records exceeds the cap', async () => {
    const tooMany = Array.from({ length: BULK_INGEST_MAX_RECORDS + 1 }, (_, i) => ({
      external_user_id: `u${i}`,
      name: 'feature_used',
    }));
    await expect(vf.events.bulk(tooMany)).rejects.toBeInstanceOf(RangeError);
  });
});

describe('chunk()', () => {
  it('slices a small array into exactly-sized chunks', () => {
    const result = [...chunk([1, 2, 3, 4, 5], 2)];
    expect(result).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('yields one chunk for input shorter than size', () => {
    const result = [...chunk([1, 2, 3], 10)];
    expect(result).toEqual([[1, 2, 3]]);
  });

  it('yields no chunks for an empty array', () => {
    const result = [...chunk([], 100)];
    expect(result).toEqual([]);
  });

  it('handles exactly aligned sizes', () => {
    const result = [...chunk([1, 2, 3, 4], 2)];
    expect(result).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it('throws on non-positive sizes', () => {
    expect(() => [...chunk([1, 2], 0)]).toThrow(RangeError);
    expect(() => [...chunk([1, 2], -1)]).toThrow(RangeError);
    expect(() => [...chunk([1, 2], 1.5)]).toThrow(RangeError);
  });

  it('end-to-end pattern: chunk + identifyBulk for >1000-record backfill', async () => {
    // Response bodies are streams — they can only be consumed once, so
    // a fresh Response per call is required for multi-call assertions.
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            data: { accepted: 0, rejected: 0, errors: [] },
            meta: { received: 0 },
          }),
          { status: 200 },
        ),
      ),
    ) as ReturnType<typeof vi.fn>;
    const vf = new VibeFollow({
      apiKey: 'k',
      baseUrl: 'https://x',
      fetchImpl: fetchMock as typeof fetch,
    });
    // 2,500 records → 3 chunks of 1000/1000/500.
    const records = Array.from({ length: 2_500 }, (_, i) => ({
      external_user_id: `u${i}`,
    }));
    for (const slice of chunk(records, 1000)) {
      await vf.users.identifyBulk(slice);
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
