import { describe, it, expect, vi, beforeEach } from 'vitest';
import { VibeFollow } from '../index.js';

function okResponse(): Response {
  return new Response(JSON.stringify({ data: { accepted: true } }), { status: 202 });
}

function parsedBody(fetchMock: ReturnType<typeof vi.fn>, callIndex = 0): Record<string, unknown> {
  const call = fetchMock.mock.calls[callIndex] as [string, RequestInit];
  return JSON.parse(call[1].body as string) as Record<string, unknown>;
}

function calledUrl(fetchMock: ReturnType<typeof vi.fn>, callIndex = 0): string {
  return (fetchMock.mock.calls[callIndex] as [string, RequestInit])[0];
}

describe('EventsAPI.track', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let vf: VibeFollow;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(okResponse());
    vf = new VibeFollow({
      apiKey: 'k',
      baseUrl: 'https://api.example.com',
      fetchImpl: fetchMock,
    });
  });

  it('POSTs to /api/v1/events with the literal event name', async () => {
    await vf.events.track('dashboard_created', 'u_42', { source: 'wizard' });
    expect(calledUrl(fetchMock)).toBe('https://api.example.com/api/v1/events');
    const body = parsedBody(fetchMock);
    expect(body.name).toBe('dashboard_created');
    expect(body.external_user_id).toBe('u_42');
    expect(body.properties).toEqual({ source: 'wizard' });
  });

  it('allows a reserved lifecycle name at runtime (no client-side block)', async () => {
    await expect(
      vf.events.track('user_signed_up', 'u_1', { plan: 'test' }),
    ).resolves.toBeUndefined();
  });

  it('defaults properties to an empty object when omitted', async () => {
    await vf.events.track('simple_event', 'u_1');
    expect(parsedBody(fetchMock).properties).toEqual({});
  });
});

describe('EventsAPI.batch', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let vf: VibeFollow;

  beforeEach(() => {
    vi.useRealTimers();
    fetchMock = vi.fn().mockResolvedValue(okResponse());
    vf = new VibeFollow({
      apiKey: 'k',
      baseUrl: 'https://api.example.com',
      fetchImpl: fetchMock,
    });
  });

  it('flushes to /api/v1/events/batch when the queue reaches maxSize', async () => {
    const batch = vf.events.batch({ maxSize: 2, maxAgeMs: 60_000 });
    batch.track('e_a', 'u_1');
    batch.track('e_b', 'u_1');
    // Auto-flush is fire-and-forget — drain via explicit flush to await completion.
    await batch.flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(calledUrl(fetchMock)).toBe('https://api.example.com/api/v1/events/batch');
    const body = parsedBody(fetchMock);
    const events = body.events as Array<Record<string, unknown>>;
    expect(events).toHaveLength(2);
    expect(events[0].name).toBe('e_a');
    expect(events[1].name).toBe('e_b');
  });

  it('flushes via timer after maxAgeMs', async () => {
    vi.useFakeTimers();
    fetchMock = vi.fn().mockResolvedValue(okResponse());
    vf = new VibeFollow({
      apiKey: 'k',
      baseUrl: 'https://api.example.com',
      fetchImpl: fetchMock,
    });
    const batch = vf.events.batch({ maxSize: 100, maxAgeMs: 1000 });
    batch.track('e_a', 'u_1');
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1100);
    // Allow the fire-and-forget flush microtask to complete.
    await vi.runAllTimersAsync();
    vi.useRealTimers();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(calledUrl(fetchMock)).toBe('https://api.example.com/api/v1/events/batch');
  });

  it('explicit flush() drains the queue', async () => {
    const batch = vf.events.batch({ maxSize: 100, maxAgeMs: 60_000 });
    batch.track('e_a', 'u_1', { x: 1 });
    batch.track('e_b', 'u_2', { x: 2 });
    await batch.flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = parsedBody(fetchMock);
    expect((body.events as Array<unknown>).length).toBe(2);
  });

  it('flush() on an empty batch is a no-op (no HTTP call)', async () => {
    const batch = vf.events.batch();
    await batch.flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('second flush() after a drain is a no-op until more events are queued', async () => {
    const batch = vf.events.batch({ maxSize: 100, maxAgeMs: 60_000 });
    batch.track('e_a', 'u_1');
    await batch.flush();
    await batch.flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('defaults suppressTriggers=false in the batch body', async () => {
    const batch = vf.events.batch({ maxSize: 100, maxAgeMs: 60_000 });
    batch.track('e_a', 'u_1');
    await batch.flush();
    const body = parsedBody(fetchMock);
    expect(body.suppressTriggers).toBe(false);
  });

  it('forwards suppressTriggers=true when configured (historical backfill)', async () => {
    const batch = vf.events.batch({
      maxSize: 100,
      maxAgeMs: 60_000,
      suppressTriggers: true,
    });
    batch.track('user_signed_up', 'historical-u-1');
    await batch.flush();
    const body = parsedBody(fetchMock);
    expect(body.suppressTriggers).toBe(true);
  });
});
