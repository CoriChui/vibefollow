/**
 * Unit tests for StripeConnectionService.
 *
 * Stripe construction is injected via the STRIPE_CLIENT_FACTORY provider token,
 * so tests override it with a no-network stub (no jest.spyOn needed on the
 * module export — that approach breaks under SWC's configurable:false exports).
 *
 * CryptoService and PrismaService are provided as jest mocks.
 */

import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { StripeConnectionService, STRIPE_CLIENT_FACTORY } from './stripe-connection.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { CryptoService } from '../../common/crypto/crypto.service.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-a000-000000000001';
const ACCOUNT_ID = 'acct_test123';
const RESTRICTED_KEY = 'rk_test_abc123';
const TEST_KEY = 'sk_test_abc123';
const LIVE_KEY = 'sk_live_abc123';
const ENCRYPTED = Buffer.from('fake-encrypted-bytes');

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'row-id',
    projectId: PROJECT_ID,
    accessToken: ENCRYPTED,
    stripeAccountId: ACCOUNT_ID,
    status: 'active',
    lastBackfillAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('StripeConnectionService', () => {
  let service: StripeConnectionService;
  let prismaConnection: {
    findUnique: jest.Mock;
    upsert: jest.Mock;
    deleteMany: jest.Mock;
    updateMany: jest.Mock;
  };
  let crypto: { encrypt: jest.Mock; decrypt: jest.Mock };

  // Fake Stripe client — no network. The validator probes customers.list
  // (the required Customers:read scope); accounts.retrieve is best-effort for
  // the display account id and may legitimately fail on a restricted key.
  const customersListMock = jest.fn().mockResolvedValue({ data: [], object: 'list' });
  const stripeRetrieveMock = jest.fn().mockResolvedValue({ id: ACCOUNT_ID });
  const fakeStripeClient = {
    customers: { list: customersListMock },
    accounts: { retrieve: stripeRetrieveMock },
  };
  const stripeFactory = jest.fn().mockReturnValue(fakeStripeClient);

  beforeEach(async () => {
    jest.clearAllMocks();
    customersListMock.mockResolvedValue({ data: [], object: 'list' });
    stripeRetrieveMock.mockResolvedValue({ id: ACCOUNT_ID });
    stripeFactory.mockReturnValue(fakeStripeClient);

    prismaConnection = {
      findUnique: jest.fn(),
      upsert: jest.fn().mockResolvedValue(makeRow()),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    };

    crypto = {
      encrypt: jest.fn().mockReturnValue(ENCRYPTED),
      decrypt: jest.fn().mockReturnValue(RESTRICTED_KEY),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StripeConnectionService,
        {
          provide: PrismaService,
          useValue: { stripeConnection: prismaConnection },
        },
        { provide: CryptoService, useValue: crypto },
        { provide: STRIPE_CLIENT_FACTORY, useValue: stripeFactory },
      ],
    }).compile();

    service = module.get(StripeConnectionService);
  });

  // ── connect ───────────────────────────────────────────────────────────────

  describe('connect', () => {
    it('accepts rk_ key: validates via customers.list, encrypt, upsert, returns {stripeAccountId, status}', async () => {
      const result = await service.connect(PROJECT_ID, RESTRICTED_KEY);

      expect(stripeFactory).toHaveBeenCalledWith(RESTRICTED_KEY);
      // Validation probes the REQUIRED scope (Customers:read), not accounts.retrieve
      expect(customersListMock).toHaveBeenCalledWith({ limit: 1 });
      expect(crypto.encrypt).toHaveBeenCalledWith(RESTRICTED_KEY);
      expect(prismaConnection.upsert).toHaveBeenCalledTimes(1);
      const upsertCall = prismaConnection.upsert.mock.calls[0] as [
        {
          where: { projectId: string };
          create: Record<string, unknown>;
          update: Record<string, unknown>;
        },
      ];
      expect(upsertCall[0].where).toEqual({ projectId: PROJECT_ID });
      expect(upsertCall[0].create).toMatchObject({ status: 'active', stripeAccountId: ACCOUNT_ID });
      expect(upsertCall[0].update).toMatchObject({ status: 'active', stripeAccountId: ACCOUNT_ID });
      expect(result).toEqual({ stripeAccountId: ACCOUNT_ID, status: 'active' });
      // Never returns the key
      expect(JSON.stringify(result)).not.toContain(RESTRICTED_KEY);
    });

    it('accepts sk_test_ key', async () => {
      await expect(service.connect(PROJECT_ID, TEST_KEY)).resolves.toMatchObject({
        stripeAccountId: ACCOUNT_ID,
      });
      expect(stripeFactory).toHaveBeenCalledWith(TEST_KEY);
    });

    it('rejects sk_live_ key with stripe_live_key_rejected BEFORE any network call', async () => {
      let caughtError: BadRequestException | undefined;
      try {
        await service.connect(PROJECT_ID, LIVE_KEY);
      } catch (err: unknown) {
        caughtError = err as BadRequestException;
      }
      expect(caughtError).toBeInstanceOf(BadRequestException);
      const body = caughtError!.getResponse() as { errors: Array<{ code: string }> };
      expect(body.errors[0].code).toBe('stripe_live_key_rejected');
      // Network must NOT have been called
      expect(stripeFactory).not.toHaveBeenCalled();
      // Nothing stored
      expect(prismaConnection.upsert).not.toHaveBeenCalled();
    });

    it('returns stripe_key_invalid and stores nothing when customers.list throws', async () => {
      customersListMock.mockRejectedValueOnce(new Error('Invalid API key'));

      let caughtError: BadRequestException | undefined;
      try {
        await service.connect(PROJECT_ID, RESTRICTED_KEY);
      } catch (err: unknown) {
        caughtError = err as BadRequestException;
      }
      expect(caughtError).toBeInstanceOf(BadRequestException);
      const body = caughtError!.getResponse() as { errors: Array<{ code: string }> };
      expect(body.errors[0].code).toBe('stripe_key_invalid');
      expect(prismaConnection.upsert).not.toHaveBeenCalled();
    });

    it('still connects when accounts.retrieve 403s — a least-privilege key lacks Account scope; stores empty account id', async () => {
      // This is the real-world case: the founder created a key with read on
      // Customers/Subscriptions/Invoices only (exactly as instructed), which
      // does NOT carry Account:read. customers.list succeeds → key is valid →
      // connect must succeed with a blank display account id.
      stripeRetrieveMock.mockRejectedValueOnce(new Error('insufficient permissions for Account'));

      const result = await service.connect(PROJECT_ID, RESTRICTED_KEY);

      expect(customersListMock).toHaveBeenCalledWith({ limit: 1 });
      expect(prismaConnection.upsert).toHaveBeenCalledTimes(1);
      const upsertCall = prismaConnection.upsert.mock.calls[0] as [
        { create: Record<string, unknown> },
      ];
      expect(upsertCall[0].create).toMatchObject({ status: 'active', stripeAccountId: '' });
      expect(result).toEqual({ stripeAccountId: '', status: 'active' });
    });
  });

  // ── getClient ─────────────────────────────────────────────────────────────

  describe('getClient', () => {
    it('decrypts and returns a Stripe instance for an active row', async () => {
      prismaConnection.findUnique.mockResolvedValue(makeRow());

      const client = await service.getClient(PROJECT_ID);

      expect(crypto.decrypt).toHaveBeenCalledWith(ENCRYPTED);
      expect(stripeFactory).toHaveBeenCalledWith(RESTRICTED_KEY);
      expect(client).toBe(fakeStripeClient);
    });

    it('throws stripe_not_connected when no row exists', async () => {
      prismaConnection.findUnique.mockResolvedValue(null);

      let caughtError: BadRequestException | undefined;
      try {
        await service.getClient(PROJECT_ID);
      } catch (err: unknown) {
        caughtError = err as BadRequestException;
      }
      expect(caughtError).toBeInstanceOf(BadRequestException);
      const body = caughtError!.getResponse() as { errors: Array<{ code: string }> };
      expect(body.errors[0].code).toBe('stripe_not_connected');
    });

    it('throws stripe_not_connected for a revoked row', async () => {
      prismaConnection.findUnique.mockResolvedValue(makeRow({ status: 'revoked' }));

      let caughtError: BadRequestException | undefined;
      try {
        await service.getClient(PROJECT_ID);
      } catch (err: unknown) {
        caughtError = err as BadRequestException;
      }
      expect(caughtError).toBeInstanceOf(BadRequestException);
      const body = caughtError!.getResponse() as { errors: Array<{ code: string }> };
      expect(body.errors[0].code).toBe('stripe_not_connected');
    });
  });

  // ── getStatus ─────────────────────────────────────────────────────────────

  describe('getStatus', () => {
    it('returns connected shape with stripeAccountId for an existing row — never the token', async () => {
      const row = makeRow({ lastBackfillAt: new Date('2026-01-01') });
      prismaConnection.findUnique.mockResolvedValue(row);

      const result = await service.getStatus(PROJECT_ID);

      expect(result.connected).toBe(true);
      expect(result.stripeAccountId).toBe(ACCOUNT_ID);
      expect(result.status).toBe('active');
      expect(result.lastBackfillAt).toEqual(new Date('2026-01-01'));
      // Must never leak the token
      expect(JSON.stringify(result)).not.toContain('accessToken');
      expect(JSON.stringify(result)).not.toContain(RESTRICTED_KEY);
    });

    it('returns {connected: false} when no row exists', async () => {
      prismaConnection.findUnique.mockResolvedValue(null);

      const result = await service.getStatus(PROJECT_ID);

      expect(result).toEqual({ connected: false });
    });
  });

  // ── disconnect ────────────────────────────────────────────────────────────

  describe('disconnect', () => {
    it('deletes the row for the project', async () => {
      await service.disconnect(PROJECT_ID);

      expect(prismaConnection.deleteMany).toHaveBeenCalledWith({
        where: { projectId: PROJECT_ID },
      });
    });
  });

  // ── markRevoked ───────────────────────────────────────────────────────────

  describe('markRevoked', () => {
    it('sets status to revoked', async () => {
      await service.markRevoked(PROJECT_ID);

      expect(prismaConnection.updateMany).toHaveBeenCalledWith({
        where: { projectId: PROJECT_ID },
        data: { status: 'revoked' },
      });
    });
  });
});
