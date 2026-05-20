/**
 * EmailDomainController unit spec.
 *
 * Exercises the controller's branch behaviour without spinning the full
 * Nest stack: registerDomain ownership / existing-domain / Postmark
 * race-safety paths, getDomain not-registered path, recheck + revalidate
 * pass-through. Companion to email-domain.service.spec.ts.
 */

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EmailDomainController } from './email-domain.controller.js';
import type { EmailDomainService } from './email-domain.service.js';
import type { PrismaService } from '../../database/prisma.service.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import type { Domain } from '@prisma/client';

function makeFounder(): FounderWithoutPassword {
  return {
    id: 'f-1',
    email: 'f@example.com',
    name: 'F',
    avatarUrl: null,
    googleSub: null,
    status: 'active',
    lastLoginAt: null,
    plan: 'trial',
    planExpiresAt: null,
    planAnniversary: null,
    stripeCustomerId: null,
    chatFirstUiMode: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function makeDomain(overrides: Partial<Domain> = {}): Domain {
  return {
    id: 'd-1',
    projectId: 'p-1',
    name: 'acme.io',
    postmarkDomainId: '12345',
    dkimHost: 'pm._domainkey.acme.io',
    dkimTextValue: 'k=rsa; p=ABC',
    returnPathCnameValue: 'pm.mtasv.net',
    dkimVerified: false,
    dkimVerifiedAt: null,
    transientSendActive: true,
    postmarkSignatureId: null,
    signaturePendingDelete: false,
    status: 'pending_dns',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

interface Mocks {
  prisma: { project: { findFirst: jest.Mock } };
  service: {
    getDomainForProject: jest.Mock;
    registerDomain: jest.Mock;
    requestRecheck: jest.Mock;
    revalidateDkim: jest.Mock;
    buildDnsRecords: jest.Mock;
  };
}

function build(ownsProject = true): { ctrl: EmailDomainController; mocks: Mocks } {
  const mocks: Mocks = {
    prisma: {
      project: {
        findFirst: jest
          .fn()
          .mockResolvedValue(ownsProject ? { id: 'p-1', founderId: 'f-1' } : null),
      },
    },
    service: {
      getDomainForProject: jest.fn(),
      registerDomain: jest.fn(),
      requestRecheck: jest.fn(),
      revalidateDkim: jest.fn(),
      buildDnsRecords: jest.fn().mockReturnValue({
        dkimHost: 'pm._domainkey.acme.io',
        dkimTextValue: 'k=rsa; p=ABC',
        returnPathCnameValue: 'pm.mtasv.net',
        recommendedDmarcTxt: 'v=DMARC1; p=quarantine',
      }),
    },
  };
  const ctrl = new EmailDomainController(
    mocks.prisma as unknown as PrismaService,
    mocks.service as unknown as EmailDomainService,
  );
  return { ctrl, mocks };
}

describe('EmailDomainController.registerDomain', () => {
  it('throws 404 project_not_found when founder does not own the project', async () => {
    const { ctrl } = build(false);
    await expect(ctrl.registerDomain(makeFounder(), 'p-1', { domain: 'acme.io' })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('throws 400 domain_already_registered when a domain row exists for the project', async () => {
    const { ctrl, mocks } = build();
    mocks.service.getDomainForProject.mockResolvedValueOnce(makeDomain());
    await expect(
      ctrl.registerDomain(makeFounder(), 'p-1', { domain: 'acme.io' }),
    ).rejects.toMatchObject({
      response: {
        errors: [expect.objectContaining({ code: 'domain_already_registered' })],
      },
    });
    expect(mocks.service.registerDomain).not.toHaveBeenCalled();
  });

  it('translates Prisma P2002 race into domain_already_registered (TOCTOU loser)', async () => {
    const { ctrl, mocks } = build();
    mocks.service.getDomainForProject.mockResolvedValueOnce(null);
    const p2002Err = Object.assign(new Error('Unique constraint'), { code: 'P2002' });
    mocks.service.registerDomain.mockRejectedValueOnce(p2002Err);
    await expect(
      ctrl.registerDomain(makeFounder(), 'p-1', { domain: 'acme.io' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('translates Postmark "already exists" race into domain_already_registered', async () => {
    const { ctrl, mocks } = build();
    mocks.service.getDomainForProject.mockResolvedValueOnce(null);
    mocks.service.registerDomain.mockRejectedValueOnce(
      new Error('A Domain with this name already exists.'),
    );
    await expect(
      ctrl.registerDomain(makeFounder(), 'p-1', { domain: 'acme.io' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('re-throws non-race errors unchanged so the global filter handles them', async () => {
    const { ctrl, mocks } = build();
    mocks.service.getDomainForProject.mockResolvedValueOnce(null);
    const boom = new Error('Postmark 503 service unavailable');
    mocks.service.registerDomain.mockRejectedValueOnce(boom);
    await expect(ctrl.registerDomain(makeFounder(), 'p-1', { domain: 'acme.io' })).rejects.toBe(
      boom,
    );
  });

  it('happy path: returns domain + dnsRecords from the service', async () => {
    const { ctrl, mocks } = build();
    mocks.service.getDomainForProject.mockResolvedValueOnce(null);
    const domain = makeDomain();
    mocks.service.registerDomain.mockResolvedValueOnce({
      domain,
      dnsRecords: {
        dkimHost: 'pm._domainkey.acme.io',
        dkimTextValue: 'k=rsa; p=ABC',
        returnPathCnameValue: 'pm.mtasv.net',
        recommendedDmarcTxt: 'v=DMARC1; p=quarantine',
      },
    });
    const result = await ctrl.registerDomain(makeFounder(), 'p-1', { domain: 'acme.io' });
    expect(result.domain).toBe(domain);
    expect(result.dnsRecords.dkimHost).toBe('pm._domainkey.acme.io');
  });

  it('handles non-Error throwables (string err) through the race-detector regex', async () => {
    const { ctrl, mocks } = build();
    mocks.service.getDomainForProject.mockResolvedValueOnce(null);
    mocks.service.registerDomain.mockRejectedValueOnce('Postmark says already registered');
    await expect(
      ctrl.registerDomain(makeFounder(), 'p-1', { domain: 'acme.io' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('EmailDomainController.getDomain', () => {
  it('throws 404 project_not_found when founder does not own the project', async () => {
    const { ctrl } = build(false);
    await expect(ctrl.getDomain(makeFounder(), 'p-1')).rejects.toThrow(NotFoundException);
  });

  it('throws 404 domain_not_registered when no Domain row exists', async () => {
    const { ctrl, mocks } = build();
    mocks.service.getDomainForProject.mockResolvedValueOnce(null);
    await expect(ctrl.getDomain(makeFounder(), 'p-1')).rejects.toMatchObject({
      response: {
        errors: [expect.objectContaining({ code: 'domain_not_registered' })],
      },
    });
  });

  it('returns domain + buildDnsRecords output when Domain row exists', async () => {
    const { ctrl, mocks } = build();
    const domain = makeDomain();
    mocks.service.getDomainForProject.mockResolvedValueOnce(domain);
    const result = await ctrl.getDomain(makeFounder(), 'p-1');
    expect(result.domain).toBe(domain);
    expect(mocks.service.buildDnsRecords).toHaveBeenCalledWith(domain);
  });
});

describe('EmailDomainController.recheckDomain / revalidateDomain', () => {
  it('recheckDomain checks ownership and forwards to service.requestRecheck', async () => {
    const { ctrl, mocks } = build();
    mocks.service.requestRecheck.mockResolvedValueOnce({ enqueued: true });
    const result = await ctrl.recheckDomain(makeFounder(), 'p-1');
    expect(result).toEqual({ data: { enqueued: true } });
    expect(mocks.prisma.project.findFirst).toHaveBeenCalled();
  });

  it('recheckDomain 404s when founder does not own the project', async () => {
    const { ctrl } = build(false);
    await expect(ctrl.recheckDomain(makeFounder(), 'p-1')).rejects.toThrow(NotFoundException);
  });

  it('revalidateDomain returns the service stillVerified verdict', async () => {
    const { ctrl, mocks } = build();
    mocks.service.revalidateDkim.mockResolvedValueOnce({ stillVerified: false });
    const result = await ctrl.revalidateDomain(makeFounder(), 'p-1');
    expect(result).toEqual({ data: { stillVerified: false } });
  });

  it('revalidateDomain 404s when founder does not own the project', async () => {
    const { ctrl } = build(false);
    await expect(ctrl.revalidateDomain(makeFounder(), 'p-1')).rejects.toThrow(NotFoundException);
  });
});
