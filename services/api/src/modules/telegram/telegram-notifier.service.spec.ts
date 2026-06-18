/**
 * TelegramNotifierService — unit tests.
 *
 * Mocks global.fetch + ConfigService stub.
 * Covers: no-op when env unset, no-op for excluded domains,
 * fetch called when configured + allowed, errors swallowed,
 * notifyRegistration (demo vs organic vs no-op).
 */

process.env.TZ = 'UTC';

import type { Env } from '@ai-revenue-manager/shared';
import { ConfigService } from '@nestjs/config';

import { TelegramNotifierService, isExcludedDemoDomain } from './telegram-notifier.service.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeConfig(token?: string, chatId?: string): ConfigService<Env, true> {
  return {
    get: jest.fn((key: string) => {
      if (key === 'DEMO_TELEGRAM_BOT_TOKEN') return token;
      if (key === 'DEMO_TELEGRAM_CHAT_ID') return chatId;
      return undefined;
    }),
  } as unknown as ConfigService<Env, true>;
}

function makeNotifier(token?: string, chatId?: string): TelegramNotifierService {
  return new TelegramNotifierService(makeConfig(token, chatId));
}

function makeFetchOk(): jest.SpyInstance {
  return jest.spyOn(global, 'fetch').mockResolvedValue({
    ok: true,
    text: () => Promise.resolve('ok'),
  } as unknown as Response);
}

// ── isExcludedDemoDomain ──────────────────────────────────────────────────────

describe('isExcludedDemoDomain', () => {
  it.each([
    ['kaonstudio.com', true],
    ['www.kaonstudio.com', true],
    ['sub.kaonstudio.com', true],
    ['vibefollow.com', true],
    ['www.vibefollow.com', true],
    ['vibereception.com', true],
    ['www.vibereception.com', true],
    ['getvibeseo.com', true],
    ['www.getvibeseo.com', true],
    ['acme.io', false],
    ['notkaonstudio.com', false],
    ['myvibefollow.com', false],
  ])('isExcludedDemoDomain("%s") === %s', (domain, expected) => {
    expect(isExcludedDemoDomain(domain)).toBe(expected);
  });
});

// ── TelegramNotifierService ───────────────────────────────────────────────────

describe('TelegramNotifierService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ── notifyLead ──────────────────────────────────────────────────────────────

  describe('notifyLead', () => {
    it('does NOT call fetch when token is unset', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier(undefined, '561250562');
      await notifier.notifyLead({ email: 'a@b.com', domain: 'acme.io' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('does NOT call fetch when chatId is unset', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', undefined);
      await notifier.notifyLead({ email: 'a@b.com', domain: 'acme.io' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('does NOT call fetch for excluded domain: getvibeseo.com', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyLead({ email: 'a@b.com', domain: 'getvibeseo.com' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('does NOT call fetch for excluded domain with www prefix: www.vibereception.com', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyLead({ email: 'a@b.com', domain: 'www.vibereception.com' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('calls fetch once when configured and domain is allowed (acme.io)', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyLead({ email: 'founder@acme.io', domain: 'acme.io' });
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('sends the correct chat_id and includes email + domain in body', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyLead({ email: 'founder@acme.io', domain: 'acme.io' });

      expect(spy).toHaveBeenCalledTimes(1);
      const [url, init] = spy.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('sendMessage');

      const body = JSON.parse(init.body as string) as { chat_id: string; text: string };
      expect(body.chat_id).toBe('561250562');
      expect(body.text).toContain('founder@acme.io');
      expect(body.text).toContain('acme.io');
    });

    it('uses (no email) placeholder when email is absent', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyLead({ domain: 'acme.io' });

      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string) as { text: string };
      expect(body.text).toContain('(no email)');
    });

    it('includes productName and event labels when provided', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyLead({
        email: 'founder@acme.io',
        domain: 'acme.io',
        productName: 'AcmeSaaS',
        events: [{ label: 'User Signed Up' }, { label: 'Trial Started' }],
      });

      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string) as { text: string };
      expect(body.text).toContain('AcmeSaaS');
      expect(body.text).toContain('User Signed Up');
      expect(body.text).toContain('Trial Started');
    });

    it('resolves without throwing when fetch rejects', async () => {
      jest.spyOn(global, 'fetch').mockRejectedValueOnce(new Error('network failure'));
      const notifier = makeNotifier('bot:token123', '561250562');
      await expect(
        notifier.notifyLead({ email: 'a@acme.io', domain: 'acme.io' }),
      ).resolves.toBeUndefined();
    });

    it('resolves without throwing when response is not ok', async () => {
      jest.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: false,
        status: 429,
        text: () => Promise.resolve('Too Many Requests'),
      } as unknown as Response);
      const notifier = makeNotifier('bot:token123', '561250562');
      await expect(notifier.notifyLead({ domain: 'acme.io' })).resolves.toBeUndefined();
    });
  });

  // ── notifyGenerated ─────────────────────────────────────────────────────────

  describe('notifyGenerated', () => {
    const baseInput = {
      email: 'founder@acme.io',
      domain: 'acme.io',
      eventLabel: 'User Signed Up',
      subject: 'Welcome aboard!',
      openRatePct: 57,
      ctaRatePct: 4.5,
      sendDayCopy: 'sends immediately when they sign up',
    };

    it('does NOT call fetch when token is unset', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier(undefined, '561250562');
      await notifier.notifyGenerated(baseInput);
      expect(spy).not.toHaveBeenCalled();
    });

    it('does NOT call fetch for excluded domain: getvibeseo.com', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyGenerated({ ...baseInput, domain: 'getvibeseo.com' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('does NOT call fetch for www.vibereception.com', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyGenerated({ ...baseInput, domain: 'www.vibereception.com' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('calls fetch once when configured and domain is allowed', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyGenerated(baseInput);
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('sends correct chat_id and message content', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyGenerated(baseInput);

      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string) as { chat_id: string; text: string };
      expect(body.chat_id).toBe('561250562');
      expect(body.text).toContain('founder@acme.io');
      expect(body.text).toContain('acme.io');
      expect(body.text).toContain('User Signed Up');
      expect(body.text).toContain('Welcome aboard!');
      expect(body.text).toContain('57');
      expect(body.text).toContain('4.5');
      expect(body.text).toContain('sends immediately when they sign up');
    });

    it('uses (no email) placeholder when email is absent', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyGenerated({ ...baseInput, email: undefined });

      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string) as { text: string };
      expect(body.text).toContain('(no email)');
    });

    it('resolves without throwing when fetch rejects', async () => {
      jest.spyOn(global, 'fetch').mockRejectedValueOnce(new Error('network failure'));
      const notifier = makeNotifier('bot:token123', '561250562');
      await expect(notifier.notifyGenerated(baseInput)).resolves.toBeUndefined();
    });
  });

  // ── notifyRegistration ──────────────────────────────────────────────────────

  describe('notifyRegistration', () => {
    it('does NOT call fetch when token is unset', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier(undefined, '561250562');
      await notifier.notifyRegistration({ email: 'a@acme.io', viaDemo: false });
      expect(spy).not.toHaveBeenCalled();
    });

    it('does NOT call fetch when chatId is unset', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', undefined);
      await notifier.notifyRegistration({ email: 'a@acme.io', viaDemo: false });
      expect(spy).not.toHaveBeenCalled();
    });

    it('sends demo lead message when viaDemo is true', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyRegistration({
        email: 'founder@acme.io',
        name: 'Alice',
        viaDemo: true,
        demoDomain: 'acme.io',
      });

      expect(spy).toHaveBeenCalledTimes(1);
      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string) as { text: string };
      expect(body.text).toContain('Demo lead registered');
      expect(body.text).toContain('founder@acme.io');
      expect(body.text).toContain('acme.io');
    });

    it('sends organic signup message when viaDemo is false', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyRegistration({
        email: 'organic@startup.io',
        name: 'Bob',
        viaDemo: false,
      });

      expect(spy).toHaveBeenCalledTimes(1);
      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string) as { text: string };
      expect(body.text).toContain('New signup (no demo)');
      expect(body.text).toContain('organic@startup.io');
    });

    it('does NOT exclude internal domains for registration (domain-filter bypass)', async () => {
      // Registration notifs intentionally bypass the demo domain exclusion.
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyRegistration({
        email: 'test@kaonstudio.com',
        viaDemo: false,
      });
      // Should still call fetch — no domain exclusion for registration.
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('uses ? placeholder when demoDomain is null', async () => {
      const spy = makeFetchOk();
      const notifier = makeNotifier('bot:token123', '561250562');
      await notifier.notifyRegistration({
        email: 'founder@acme.io',
        viaDemo: true,
        demoDomain: null,
      });

      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string) as { text: string };
      expect(body.text).toContain('Demoed: ?');
    });
  });
});
