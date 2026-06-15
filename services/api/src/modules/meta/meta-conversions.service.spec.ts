/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, @typescript-eslint/require-await */
import { MetaConversionsService } from './meta-conversions.service';

const cfg = (vals: Record<string, string | undefined>) => ({ get: (k: string) => vals[k] }) as any;

describe('MetaConversionsService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('is a no-op (returns null, no fetch) when pixel/token are unset', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch' as any);
    const svc = new MetaConversionsService(cfg({}));
    expect(svc.isConfigured()).toBe(false);
    const id = await svc.sendCompleteRegistrationEvent({ email: 'a@b.com', userId: 'u1' });
    expect(id).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('posts a CompleteRegistration event with hashed em + external_id', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch' as any)
      .mockResolvedValue({ ok: true, text: async () => '{"events_received":1}' } as any);
    const svc = new MetaConversionsService(
      cfg({ META_PIXEL_ID: 'PIX', META_ACCESS_TOKEN: 'TOK', NODE_ENV: 'production' }),
    );
    const id = await svc.sendCompleteRegistrationEvent({
      email: 'A@B.com',
      userId: 'founder-1',
      metaEventId: 'founder-1:registration',
    });
    expect(id).toBe('founder-1:registration');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://graph.facebook.com/v22.0/PIX/events');
    const payload = JSON.parse((init as any).body);
    const event = payload.data[0];
    expect(event.event_name).toBe('CompleteRegistration');
    expect(event.event_id).toBe('founder-1:registration');
    // em is sha-256 of the lowercased email — 64 hex chars, never the raw email
    expect(event.user_data.em[0]).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(event.user_data)).not.toContain('A@B.com');
    expect(event.user_data.external_id[0]).toMatch(/^[a-f0-9]{64}$/);
    // production omits the test_event_code
    expect(payload.test_event_code).toBeUndefined();
  });

  it('sends a custom funnel event with merged custom_data', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch' as any)
      .mockResolvedValue({ ok: true, text: async () => '{}' } as any);
    const svc = new MetaConversionsService(cfg({ META_PIXEL_ID: 'PIX', META_ACCESS_TOKEN: 'TOK' }));
    await svc.sendCustomEvent(
      'CompleteOnboarding',
      { email: 'a@b.com', userId: 'u1', metaEventId: 'u1:onboarding_complete' },
      { step: 2 },
    );
    const payload = JSON.parse((fetchSpy.mock.calls[0][1] as any).body);
    expect(payload.data[0].event_name).toBe('CompleteOnboarding');
    expect(payload.data[0].custom_data).toEqual({ step: 2 });
  });

  it('returns null (swallows) when the API responds non-OK', async () => {
    jest
      .spyOn(global, 'fetch' as any)
      .mockResolvedValue({ ok: false, status: 400, text: async () => 'bad' } as any);
    const svc = new MetaConversionsService(cfg({ META_PIXEL_ID: 'PIX', META_ACCESS_TOKEN: 'TOK' }));
    const id = await svc.sendCustomEvent('OnboardingStart', { email: 'a@b.com', userId: 'u1' });
    expect(id).toBeNull();
  });
});
