import { resolveFromAddress } from './resolve-from-address.js';

describe('resolveFromAddress', () => {
  it('uses the founder domain once DKIM is verified', () => {
    expect(
      resolveFromAddress({
        localpart: 'hello',
        domainName: 'acme.io',
        dkimVerified: true,
        trialParentDomain: 'send.vibefollow.com',
      }),
    ).toBe('hello@acme.io');
  });

  // Pre-verification trial sends go from the shared parent with a BARE
  // localpart — never `hello+<slug>@…`. Plus-addressing on a shared trial
  // subdomain reads as spoofing to Gmail and hurt inbox placement (the
  // VibeSEO spam incident); SendOrchestrator already dropped the slug.
  it('uses a bare localpart on the trial parent before DKIM verification', () => {
    expect(
      resolveFromAddress({
        localpart: 'hello',
        domainName: 'acme.io',
        dkimVerified: false,
        trialParentDomain: 'send.vibefollow.com',
      }),
    ).toBe('hello@send.vibefollow.com');
  });

  it('honours a custom localpart', () => {
    expect(
      resolveFromAddress({
        localpart: 'team',
        domainName: 'acme.io',
        dkimVerified: false,
        trialParentDomain: 'send.vibefollow.com',
      }),
    ).toBe('team@send.vibefollow.com');
  });
});
