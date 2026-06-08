/**
 * StripeConnectionService
 *
 * Stores, retrieves, and manages the founder's Stripe restricted key for a
 * project. The key is encrypted at rest via CryptoService (AES-256-GCM) and
 * NEVER returned or logged after storage.
 *
 * Key invariants:
 *   - Only `rk_` (restricted) and `sk_test_` (test-mode secret) keys are
 *     accepted. Live secret keys (`sk_live_`) are rejected before any network
 *     call to prevent write-capable keys from ever entering the system.
 *   - The key is validated live by calling `stripe.accounts.retrieve()` to
 *     confirm it works and to capture the `acct_…` id.
 *   - The encrypted bytes are stored; the plaintext is never persisted or
 *     returned in any response.
 *
 * Stripe construction uses the `STRIPE_CLIENT_FACTORY` injection token so
 * unit tests can substitute a no-network stub via provider override without
 * any module-export monkey-patching.
 */

import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import Stripe from 'stripe';
import { PrismaService } from '../../database/prisma.service.js';
import { CryptoService } from '../../common/crypto/crypto.service.js';

// ── Injection token for the Stripe factory ────────────────────────────────────

export const STRIPE_CLIENT_FACTORY = Symbol('STRIPE_CLIENT_FACTORY');

/** Type of the injected factory. */
export type StripeClientFactory = (key: string) => Stripe;

/**
 * Default provider value: constructs a Stripe SDK instance.
 * Exported so `stripe-connector.module.ts` can register it, and so
 * integration tests can override it with a no-network stub.
 */
export function createStripeClient(key: string): Stripe {
  return new Stripe(key);
}

// ── Return shapes ─────────────────────────────────────────────────────────────

export interface ConnectResult {
  stripeAccountId: string;
  status: string;
}

export interface StripeStatus {
  connected: boolean;
  stripeAccountId?: string;
  lastBackfillAt?: Date | null;
  status?: string;
}

// ── Service ───────────────────────────────────────────────────────────────────

@Injectable()
export class StripeConnectionService {
  private readonly logger = new Logger(StripeConnectionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    @Inject(STRIPE_CLIENT_FACTORY) private readonly stripeFactory: StripeClientFactory,
  ) {}

  /**
   * Connects a founder's Stripe account to the project.
   *
   * Steps:
   *   1. Validate key shape (reject sk_live_ before any network call).
   *   2. Call stripe.accounts.retrieve() to prove key validity and capture
   *      the acct_… id.
   *   3. Encrypt the key and upsert the stripe_connections row.
   *   4. Return { stripeAccountId, status } — never the key.
   */
  async connect(projectId: string, restrictedKey: string): Promise<ConnectResult> {
    // 1. Key-shape guard — must come BEFORE any network call
    this.assertKeyShape(restrictedKey);

    // 2. Validate the key against a scope we actually REQUIRE. We probe
    //    customers.list (Customers:read) — NOT accounts.retrieve, which needs
    //    the Account:read scope a correctly least-privileged key (Customers /
    //    Subscriptions / Invoices read only) does not carry. Validating with
    //    accounts.retrieve would reject exactly the keys we instruct founders
    //    to create.
    const stripe = this.stripeFactory(restrictedKey);
    try {
      await stripe.customers.list({ limit: 1 });
    } catch {
      // Do NOT log the key itself — log only that it failed
      this.logger.warn({ projectId }, 'Stripe key validation failed');
      throw new BadRequestException({
        errors: [
          {
            code: 'stripe_key_invalid',
            message:
              'The Stripe key is invalid or does not have the required permissions. ' +
              'Make sure you created a restricted key with read access to Customers, ' +
              'Subscriptions, and Invoices.',
          },
        ],
      });
    }

    // Best-effort account id for display only. A least-privilege key lacks
    // Account:read, so this commonly fails — that is fine; we store '' and the
    // UI shows a generic "Connected" state. Never fail the connect over this.
    let stripeAccountId = '';
    try {
      const account = await stripe.accounts.retrieve();
      stripeAccountId = account.id;
    } catch {
      // key has no Account scope — expected for a properly restricted key
    }

    // 3. Encrypt the key and upsert the row
    const encrypted = this.crypto.encrypt(restrictedKey);

    await this.prisma.stripeConnection.upsert({
      where: { projectId },
      create: {
        projectId,
        accessToken: encrypted,
        stripeAccountId,
        status: 'active',
      },
      update: {
        accessToken: encrypted,
        stripeAccountId,
        status: 'active',
      },
    });

    this.logger.log({ projectId, stripeAccountId }, 'Stripe connection established');

    // 4. Return — never includes the key
    return { stripeAccountId, status: 'active' };
  }

  /**
   * Decrypts the stored key and returns an authenticated Stripe client.
   * Throws stripe_not_connected if no active row exists.
   */
  async getClient(projectId: string): Promise<Stripe> {
    const row = await this.prisma.stripeConnection.findUnique({ where: { projectId } });
    if (!row || row.status !== 'active') {
      throw new BadRequestException({
        errors: [{ code: 'stripe_not_connected', message: 'No active Stripe connection found.' }],
      });
    }

    const key = this.crypto.decrypt(Buffer.from(row.accessToken));
    return this.stripeFactory(key);
  }

  /**
   * Returns the public status of the connection for the given project.
   * Never returns the access token.
   */
  async getStatus(projectId: string): Promise<StripeStatus> {
    const row = await this.prisma.stripeConnection.findUnique({ where: { projectId } });
    if (!row) {
      return { connected: false };
    }
    return {
      connected: true,
      stripeAccountId: row.stripeAccountId,
      lastBackfillAt: row.lastBackfillAt,
      status: row.status,
    };
  }

  /**
   * Deletes the Stripe connection row for the project.
   * Silently succeeds if no row exists.
   */
  async disconnect(projectId: string): Promise<void> {
    await this.prisma.stripeConnection.deleteMany({ where: { projectId } });
  }

  /**
   * Sets the connection status to 'revoked'.
   * Called by the import processor when Stripe returns 401 mid-backfill.
   */
  async markRevoked(projectId: string): Promise<void> {
    await this.prisma.stripeConnection.updateMany({
      where: { projectId },
      data: { status: 'revoked' },
    });
    this.logger.warn({ projectId }, 'Stripe connection marked revoked');
  }

  // ── Private helpers ─────────────────────────────────────────────────────────

  /**
   * Validates the key prefix. Must be called BEFORE any network call.
   *
   * Accepted: rk_ (restricted) | sk_test_ (test-mode)
   * Rejected: sk_live_ (write-capable live secret key — security risk)
   * Anything else will fail at Stripe validation instead.
   */
  private assertKeyShape(key: string): void {
    if (key.startsWith('sk_live_')) {
      throw new BadRequestException({
        errors: [
          {
            code: 'stripe_live_key_rejected',
            message:
              'Live secret keys are not accepted. Please create a restricted key in the ' +
              'Stripe Dashboard (Developers → API keys → Create restricted key) with read-only ' +
              'access to Customers, Subscriptions, and Invoices.',
          },
        ],
      });
    }
  }
}
