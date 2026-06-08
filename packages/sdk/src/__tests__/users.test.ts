/**
 * Users API — lifecycle helpers + identify.
 *
 * Each lifecycle method must emit the canonical event name from
 * `STANDARD_EVENT_NAMES` so the SDK and lifecycle engine can never drift.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { VibeFollow } from '../index.js';
import { STANDARD_EVENT_NAMES } from '../types.js';

function makeOkFetch(status = 202): typeof fetch {
  return vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ data: { accepted: true } }), { status }));
}

function parsedBody(fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown> {
  const call = fetchMock.mock.calls[0] as [string, RequestInit];
  return JSON.parse(call[1].body as string) as Record<string, unknown>;
}

function calledUrl(fetchMock: ReturnType<typeof vi.fn>): string {
  return (fetchMock.mock.calls[0] as [string, RequestInit])[0];
}

describe('UsersAPI', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let vf: VibeFollow;

  beforeEach(() => {
    fetchMock = makeOkFetch() as ReturnType<typeof vi.fn>;
    vf = new VibeFollow({
      apiKey: 'test_key_123',
      baseUrl: 'https://api.example.com',
      fetchImpl: fetchMock,
    });
  });

  it('signedUp emits the canonical user_signed_up event name', async () => {
    await vf.users.signedUp('u_1', { plan: 'trial' });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[0]);
    expect(STANDARD_EVENT_NAMES[0]).toBe('user_signed_up');
  });

  it('trialStarted emits trial_started', async () => {
    await vf.users.trialStarted('u_1', { trialDays: 14 });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[1]);
    expect(STANDARD_EVENT_NAMES[1]).toBe('trial_started');
  });

  it('featureUsed emits feature_used', async () => {
    await vf.users.featureUsed('u_1', { feature: 'export', count: 3 });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[2]);
    expect(STANDARD_EVENT_NAMES[2]).toBe('feature_used');
  });

  it('onboardingStep emits onboarding_step', async () => {
    await vf.users.onboardingStep('u_1', { step: 'setup', completed: true });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[3]);
    expect(STANDARD_EVENT_NAMES[3]).toBe('onboarding_step');
  });

  it('subscriptionChanged emits subscription_changed with interval propagated', async () => {
    await vf.users.subscriptionChanged('u_1', {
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

  it('subscriptionCancelled emits subscription_cancelled', async () => {
    await vf.users.subscriptionCancelled('u_1', { reason: 'too expensive' });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[5]);
    expect(STANDARD_EVENT_NAMES[5]).toBe('subscription_cancelled');
  });

  it('paymentFailed emits payment_failed', async () => {
    await vf.users.paymentFailed('u_1', { reason: 'card_declined' });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[6]);
    expect(STANDARD_EVENT_NAMES[6]).toBe('payment_failed');
  });

  it('trialExpiring emits trial_expiring', async () => {
    await vf.users.trialExpiring('u_1', { trialDays: 3 });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[7]);
    expect(parsedBody(fetchMock).properties).toEqual({ trialDays: 3 });
    expect(STANDARD_EVENT_NAMES[7]).toBe('trial_expiring');
  });

  it('userInvited emits user_invited', async () => {
    await vf.users.userInvited('u_1', { invitedEmail: 'peer@example.com' });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[8]);
    expect(STANDARD_EVENT_NAMES[8]).toBe('user_invited');
  });

  it('usageThresholdReached emits usage_threshold_reached with metered properties', async () => {
    await vf.users.usageThresholdReached('u_1', {
      usagePercent: 85,
      meter: 'api_calls',
      limit: 10000,
    });
    expect(parsedBody(fetchMock).name).toBe(STANDARD_EVENT_NAMES[9]);
    expect(STANDARD_EVENT_NAMES[9]).toBe('usage_threshold_reached');
    const props = parsedBody(fetchMock).properties as Record<string, unknown>;
    expect(props.usagePercent).toBe(85);
    expect(props.meter).toBe('api_calls');
    expect(props.limit).toBe(10000);
  });

  it('identify posts to /api/v1/users with user id and traits', async () => {
    await vf.users.identify('u_1', { email: 'founder@example.com', plan: 'pro' });
    expect(calledUrl(fetchMock)).toBe('https://api.example.com/api/v1/users');
    const body = parsedBody(fetchMock);
    expect(body.external_user_id).toBe('u_1');
    expect((body.traits as Record<string, unknown>).plan).toBe('pro');
  });

  it('identify forwards both known and arbitrary traits to the API', async () => {
    await vf.users.identify('u_1', {
      email: 'founder@example.com',
      name: 'Jane',
      company: 'Acme',
      tier: 'enterprise',
      customField: 'custom-value',
    });
    const traits = parsedBody(fetchMock).traits as Record<string, unknown>;
    expect(traits.name).toBe('Jane');
    expect(traits.company).toBe('Acme');
    expect(traits.tier).toBe('enterprise');
    expect(traits.customField).toBe('custom-value');
  });

  it('lifecycle helper posts to /api/v1/events with the correct Authorization header', async () => {
    await vf.users.signedUp('u_1');
    expect(calledUrl(fetchMock)).toBe('https://api.example.com/api/v1/events');
    const headers = (fetchMock.mock.calls[0] as [string, RequestInit])[1].headers as Record<
      string,
      string
    >;
    expect(headers['Authorization']).toBe('Bearer test_key_123');
  });
});
