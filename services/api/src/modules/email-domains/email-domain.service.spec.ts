/**
 * EmailDomainService.revalidateDkim — unit spec.
 *
 * The method leads with a direct public-DNS lookup against the DKIM host
 * (the only signal that reflects current DNS state) and falls through to
 * Postmark only when the resolver is inconclusive. We mock `node:dns/promises`
 * at the module boundary to exercise each branch.
 */

jest.mock('node:dns', () => ({
  promises: { resolveTxt: jest.fn() },
}));

import { promises as dnsPromises } from 'node:dns';
import type { Domain } from '@prisma/client';
import { EmailDomainService } from './email-domain.service.js';
import type { PrismaService } from '../../database/prisma.service.js';
import type { PostmarkDomainsClient } from './clients/postmark-domains.client.js';

const resolveTxtMock = dnsPromises.resolveTxt as unknown as jest.Mock;

// The DKIM TXT value Postmark hands us — `p=<base64>` is the public key
// portion that revalidateDkim extracts and compares against published DNS.
const STORED_TXT = 'k=rsa; p=ABC123DEF456';
const STORED_PUB_KEY = 'ABC123DEF456';

function makeDomain(overrides: Partial<Domain> = {}): Domain {
  return {
    id: 'd-1',
    projectId: 'p-1',
    name: 'acme.io',
    postmarkDomainId: '12345',
    dkimVerified: true,
    dkimVerifiedAt: new Date('2026-01-01T00:00:00Z'),
    dkimHost: 'pm._domainkey.acme.io',
    dkimTextValue: STORED_TXT,
    returnPathCnameValue: 'pm.mtasv.net',
    transientSendActive: false,
    postmarkSignatureId: null,
    signaturePendingDelete: false,
    status: 'verified',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

interface Mocks {
  prisma: {
    domain: {
      findUnique: jest.Mock;
      update: jest.Mock;
    };
  };
  postmark: {
    verifyDkim: jest.Mock;
    getDomain: jest.Mock;
  };
}

function build(domainOnLoad: Domain | null): { service: EmailDomainService; mocks: Mocks } {
  const mocks: Mocks = {
    prisma: {
      domain: {
        findUnique: jest.fn().mockResolvedValue(domainOnLoad),
        update: jest
          .fn()
          .mockImplementation(({ data }: { data: Partial<Domain> }) =>
            Promise.resolve({ ...(domainOnLoad ?? makeDomain()), ...data }),
          ),
      },
    },
    postmark: {
      verifyDkim: jest.fn().mockResolvedValue({ dkimUpdateStatus: 'ok', dkimVerified: true }),
      getDomain: jest.fn().mockResolvedValue({
        id: 12345,
        dkimHost: 'pm._domainkey.acme.io',
        dkimTextValue: STORED_TXT,
        returnPathCNAMEValue: 'pm.mtasv.net',
        dkimVerified: true,
      }),
    },
  };

  const service = new EmailDomainService(
    mocks.prisma as unknown as PrismaService,
    mocks.postmark as unknown as PostmarkDomainsClient,
    // ConfigService is only used in onModuleInit; revalidateDkim never reads it.
    { get: () => 'send.aifollowups.test' } as unknown as ConstructorParameters<
      typeof EmailDomainService
    >[2],
    // Queue is unused on this path.
    { add: jest.fn() } as unknown as ConstructorParameters<typeof EmailDomainService>[3],
  );
  return { service, mocks };
}

describe('EmailDomainService.revalidateDkim', () => {
  beforeEach(() => {
    resolveTxtMock.mockReset();
  });

  it('no-ops when no domain row exists for the project', async () => {
    const { service, mocks } = build(null);
    const result = await service.revalidateDkim('p-1');
    expect(result).toEqual({ stillVerified: false });
    expect(resolveTxtMock).not.toHaveBeenCalled();
    expect(mocks.postmark.verifyDkim).not.toHaveBeenCalled();
    expect(mocks.prisma.domain.update).not.toHaveBeenCalled();
  });

  it('no-ops when domain exists but is not currently verified', async () => {
    const { service, mocks } = build(
      makeDomain({ dkimVerified: false, status: 'pending_dns', transientSendActive: true }),
    );
    const result = await service.revalidateDkim('p-1');
    expect(result).toEqual({ stillVerified: false });
    expect(resolveTxtMock).not.toHaveBeenCalled();
    expect(mocks.prisma.domain.update).not.toHaveBeenCalled();
  });

  it('trusts public DNS over Postmark when the record is present and matches', async () => {
    const { service, mocks } = build(makeDomain());
    // TXT record chunked into 255-char pieces, like Postmark publishes.
    resolveTxtMock.mockResolvedValueOnce([['k=rsa; ', `p=${STORED_PUB_KEY}`]]);

    const result = await service.revalidateDkim('p-1');

    expect(result).toEqual({ stillVerified: true });
    // Postmark MUST NOT be consulted when DNS is conclusive — the whole point
    // of the DNS-first ordering is to bypass Postmark's stale cached view.
    expect(mocks.postmark.verifyDkim).not.toHaveBeenCalled();
    expect(mocks.postmark.getDomain).not.toHaveBeenCalled();
    expect(mocks.prisma.domain.update).not.toHaveBeenCalled();
  });

  it('flips back to pending_dns when DNS returns NXDOMAIN', async () => {
    const { service, mocks } = build(makeDomain());
    const nxdomain = Object.assign(new Error('queryTxt ENOTFOUND'), { code: 'ENOTFOUND' });
    resolveTxtMock.mockRejectedValueOnce(nxdomain);

    const result = await service.revalidateDkim('p-1');

    expect(result).toEqual({ stillVerified: false });
    expect(mocks.prisma.domain.update).toHaveBeenCalledWith({
      where: { id: 'd-1' },
      data: {
        dkimVerified: false,
        dkimVerifiedAt: null,
        status: 'pending_dns',
        transientSendActive: true,
      },
    });
    expect(mocks.postmark.verifyDkim).not.toHaveBeenCalled();
  });

  it('flips back to pending_dns when DNS returns NODATA', async () => {
    const { service, mocks } = build(makeDomain());
    const nodata = Object.assign(new Error('queryTxt ENODATA'), { code: 'ENODATA' });
    resolveTxtMock.mockRejectedValueOnce(nodata);

    const result = await service.revalidateDkim('p-1');

    expect(result).toEqual({ stillVerified: false });
    expect(mocks.prisma.domain.update).toHaveBeenCalled();
  });

  it('flips back to pending_dns when the host resolves but the public key no longer matches', async () => {
    const { service, mocks } = build(makeDomain());
    resolveTxtMock.mockResolvedValueOnce([['k=rsa; p=DIFFERENT_KEY_VALUE']]);

    const result = await service.revalidateDkim('p-1');

    expect(result).toEqual({ stillVerified: false });
    expect(mocks.prisma.domain.update).toHaveBeenCalled();
  });

  it('falls through to Postmark on transient resolver errors and trusts a verified Postmark response', async () => {
    const { service, mocks } = build(makeDomain());
    const servfail = Object.assign(new Error('queryTxt ESERVFAIL'), { code: 'ESERVFAIL' });
    resolveTxtMock.mockRejectedValueOnce(servfail);

    const result = await service.revalidateDkim('p-1');

    expect(result).toEqual({ stillVerified: true });
    expect(mocks.postmark.verifyDkim).toHaveBeenCalledWith(12345);
    expect(mocks.postmark.getDomain).toHaveBeenCalledWith(12345);
    expect(mocks.prisma.domain.update).not.toHaveBeenCalled();
  });

  it('falls through to Postmark on transient resolver errors and flips back when Postmark also reports broken', async () => {
    const { service, mocks } = build(makeDomain());
    resolveTxtMock.mockRejectedValueOnce(
      Object.assign(new Error('queryTxt ETIMEOUT'), { code: 'ETIMEOUT' }),
    );
    mocks.postmark.getDomain.mockResolvedValueOnce({
      id: 12345,
      dkimHost: 'pm._domainkey.acme.io',
      dkimTextValue: STORED_TXT,
      returnPathCNAMEValue: 'pm.mtasv.net',
      dkimVerified: false,
    });

    const result = await service.revalidateDkim('p-1');

    expect(result).toEqual({ stillVerified: false });
    expect(mocks.prisma.domain.update).toHaveBeenCalled();
  });

  it('does NOT downgrade the row when both DNS and Postmark errors occur (no false negatives)', async () => {
    const { service, mocks } = build(makeDomain());
    resolveTxtMock.mockRejectedValueOnce(
      Object.assign(new Error('queryTxt ESERVFAIL'), { code: 'ESERVFAIL' }),
    );
    mocks.postmark.getDomain.mockRejectedValueOnce(new Error('Postmark 503'));

    const result = await service.revalidateDkim('p-1');

    expect(result).toEqual({ stillVerified: true });
    expect(mocks.prisma.domain.update).not.toHaveBeenCalled();
  });
});
