process.env.DATABASE_URL = 'postgresql://x:y@localhost:5432/x';
process.env.JWT_SECRET = 'a'.repeat(32);
process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
process.env.OPENAI_API_KEY = 'sk-test';
process.env.ENCRYPTION_KEY = '0'.repeat(64);
process.env.CONFIRMATION_HMAC_SECRET = '0'.repeat(32);

import type { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { DomainVerifiedNotifierService } from './domain-verified-notifier.service.js';
import type { PostmarkApiClient, SendEmailParams } from './clients/postmark-api.client.js';

function makePostmark(opts: { fails?: boolean } = {}): {
  client: PostmarkApiClient;
  send: jest.Mock<
    Promise<{ messageId: string; to: string; submittedAt: string }>,
    [SendEmailParams]
  >;
} {
  const send = jest
    .fn<Promise<{ messageId: string; to: string; submittedAt: string }>, [SendEmailParams]>()
    .mockImplementation(() =>
      opts.fails
        ? Promise.reject(new Error('postmark down'))
        : Promise.resolve({ messageId: 'msg_1', to: 'x@y.com', submittedAt: '2026-05-20' }),
    );
  return {
    send,
    client: { sendEmail: send } as unknown as PostmarkApiClient,
  };
}

function makeConfig(from: string | undefined): ConfigService<Env, true> {
  return { get: () => from } as unknown as ConfigService<Env, true>;
}

const okFrom = 'noreply@vibefollow.com';

const baseInput = {
  founderEmail: 'founder@example.com',
  founderName: 'Konstantin',
  domainName: 'acme.io',
  projectName: 'Acme',
};

describe('DomainVerifiedNotifierService', () => {
  it('sends the email and returns true on success', async () => {
    const { client, send } = makePostmark();
    const svc = new DomainVerifiedNotifierService(client, makeConfig(okFrom));
    const result = await svc.notify(baseInput);
    expect(result).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    const args = send.mock.calls[0]?.[0];
    expect(args).toBeDefined();
    expect(args.from).toBe(okFrom);
    expect(args.to).toBe(baseInput.founderEmail);
    expect(args.subject).toMatch(/acme\.io/i);
    expect(args.subject).toMatch(/verified/i);
    expect(args.htmlBody).toContain('acme.io');
    expect(args.htmlBody).toContain('Acme');
    expect(args.textBody).toContain('Konstantin');
    expect(args.metadata?.systemEmail).toBe('domain_verified');
  });

  it('returns false without sending when EMAIL_FROM_FALLBACK is unset', async () => {
    const { client, send } = makePostmark();
    const svc = new DomainVerifiedNotifierService(client, makeConfig(undefined));
    await expect(svc.notify(baseInput)).resolves.toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('returns false (swallows error) when Postmark throws', async () => {
    const { client } = makePostmark({ fails: true });
    const svc = new DomainVerifiedNotifierService(client, makeConfig(okFrom));
    await expect(svc.notify(baseInput)).resolves.toBe(false);
  });

  it('falls back to the email local-part when founderName is null', async () => {
    const { client, send } = makePostmark();
    const svc = new DomainVerifiedNotifierService(client, makeConfig(okFrom));
    await svc.notify({ ...baseInput, founderName: null });
    const args = send.mock.calls[0]?.[0];
    expect(args?.textBody).toMatch(/Hi founder,/);
  });

  it('falls back when founderName is whitespace-only', async () => {
    const { client, send } = makePostmark();
    const svc = new DomainVerifiedNotifierService(client, makeConfig(okFrom));
    await svc.notify({ ...baseInput, founderName: '   ' });
    const args = send.mock.calls[0]?.[0];
    expect(args?.textBody).toMatch(/Hi founder,/);
  });
});
