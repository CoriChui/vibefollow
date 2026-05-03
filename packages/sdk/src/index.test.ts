/**
 * SDK unit tests.
 * Each named method must emit the canonical event name from STANDARD_EVENT_NAMES.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AIFollowups, AIFollowupsError } from './index.js';
import { STANDARD_EVENT_NAMES } from '@ai-revenue-manager/shared';

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeOkFetch(status = 202): typeof fetch {
  return vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ data: { accepted: true } }), { status }));
}

function makeErrorFetch(status: number, body: unknown): typeof fetch {
  // Use mockImplementation (not mockResolvedValue) so each call gets a fresh
  // Response object — the body stream is consumed on the first res.json() call.
  return vi
    .fn()
    .mockImplementation(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

function parsedBody(fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown> {
  const call = fetchMock.mock.calls[0] as [string, RequestInit];
  return JSON.parse(call[1].body as string) as Record<string, unknown>;
}

function calledUrl(fetchMock: ReturnType<typeof vi.fn>): string {
  return (fetchMock.mock.calls[0] as [string, RequestInit])[0];
}

// ── Suite ──────────────────────────────────────────────────────────────────────

describe('AIFollowups SDK', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let arm: AIFollowups;

  beforeEach(() => {
    fetchMock = makeOkFetch() as ReturnType<typeof vi.fn>;
    arm = new AIFollowups({
      apiKey: 'test_key_123',
      baseUrl: 'https://api.example.com',
      fetchImpl: fetchMock,
    });
  });

  // ── Named methods ────────────────────────────────────────────────────────────

  it('users.signedUp emits the canonical user_signed_up event name', async () => {
    await arm.users.signedUp('u_1', { plan: 'trial' });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[0]);
    expect(STANDARD_EVENT_NAMES[0]).toBe('user_signed_up');
  });

  it('users.trialStarted emits trial_started', async () => {
    await arm.users.trialStarted('u_1', { trialDays: 14 });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[1]);
    expect(STANDARD_EVENT_NAMES[1]).toBe('trial_started');
  });

  it('users.featureUsed emits feature_used', async () => {
    await arm.users.featureUsed('u_1', { feature: 'export', count: 3 });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[2]);
    expect(STANDARD_EVENT_NAMES[2]).toBe('feature_used');
  });

  it('users.onboardingStep emits onboarding_step', async () => {
    await arm.users.onboardingStep('u_1', { step: 'setup', completed: true });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[3]);
    expect(STANDARD_EVENT_NAMES[3]).toBe('onboarding_step');
  });

  it('users.subscriptionChanged emits subscription_changed', async () => {
    await arm.users.subscriptionChanged('u_1', {
      from: 'trial',
      to: 'pro',
      interval: 'yearly',
      mrr: 9900,
    });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[4]);
    expect(STANDARD_EVENT_NAMES[4]).toBe('subscription_changed');
    const props = parsedBody(fetchMock).properties as Record<string, unknown>;
    expect(props.interval).toBe('yearly');
  });

  it('users.subscriptionCancelled emits subscription_cancelled', async () => {
    await arm.users.subscriptionCancelled('u_1', { reason: 'too expensive' });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[5]);
    expect(STANDARD_EVENT_NAMES[5]).toBe('subscription_cancelled');
  });

  it('users.paymentFailed emits payment_failed', async () => {
    await arm.users.paymentFailed('u_1', { reason: 'card_declined' });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[6]);
    expect(STANDARD_EVENT_NAMES[6]).toBe('payment_failed');
  });

  it('users.trialExpiring emits trial_expiring', async () => {
    await arm.users.trialExpiring('u_1', { daysLeft: 3 });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[7]);
    expect(STANDARD_EVENT_NAMES[7]).toBe('trial_expiring');
  });

  it('users.userInvited emits user_invited', async () => {
    await arm.users.userInvited('u_1', { invitedEmail: 'peer@example.com' });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[8]);
    expect(STANDARD_EVENT_NAMES[8]).toBe('user_invited');
  });

  // ── Generic track ────────────────────────────────────────────────────────────

  it('track() emits the literal event name as-is (no transformation)', async () => {
    await arm.track('u_1', 'dashboard_created', { source: 'wizard' });
    expect(parsedBody(fetchMock).name).toBe('dashboard_created');
  });

  it('track() with a reserved name does NOT throw at runtime', async () => {
    await expect(arm.track('u_1', 'user_signed_up', { plan: 'test' })).resolves.toBeUndefined();
  });

  it('track() sends the correct userId and properties', async () => {
    await arm.track('u_42', 'custom_event', { foo: 'bar' });
    const body = parsedBody(fetchMock);
    expect(body.external_user_id).toBe('u_42');
    expect(body.properties).toEqual({ foo: 'bar' });
  });

  it('track() posts to /api/v1/events with correct Authorization header', async () => {
    await arm.track('u_1', 'some_event');
    expect(calledUrl(fetchMock)).toBe('https://api.example.com/api/v1/events');
    const call = (fetchMock.mock.calls[0] as [string, RequestInit])[1];
    expect((call.headers as Record<string, string>)['Authorization']).toBe('Bearer test_key_123');
  });

  // ── Error handling ────────────────────────────────────────────────────────────

  it('throws AIFollowupsError with message from response error envelope on non-2xx', async () => {
    fetchMock = makeErrorFetch(422, {
      errors: [{ code: 'validation', message: 'event name required', field: 'name' }],
    }) as ReturnType<typeof vi.fn>;
    arm = new AIFollowups({
      apiKey: 'k',
      baseUrl: 'https://api.example.com',
      fetchImpl: fetchMock,
    });

    await expect(arm.track('u_1', 'bad_event')).rejects.toThrow(AIFollowupsError);
    await expect(arm.track('u_1', 'bad_event')).rejects.toThrow('name: event name required');
  });

  it('throws AIFollowupsError with HTTP status code on non-JSON non-2xx response', async () => {
    fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(new Response('Internal Server Error', { status: 500 })),
      );
    arm = new AIFollowups({
      apiKey: 'k',
      baseUrl: 'https://api.example.com',
      fetchImpl: fetchMock,
    });

    await expect(arm.track('u_1', 'event')).rejects.toThrow('HTTP 500');
  });

  // ── identify ─────────────────────────────────────────────────────────────────

  it('identify() posts to /api/v1/users with user id and traits', async () => {
    await arm.identify('u_1', { email: 'founder@example.com', plan: 'pro' });
    expect(calledUrl(fetchMock)).toBe('https://api.example.com/api/v1/users');
    const body = parsedBody(fetchMock);
    expect(body.external_user_id).toBe('u_1');
    expect((body.traits as Record<string, unknown>).plan).toBe('pro');
  });
});
