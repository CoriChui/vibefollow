/**
 * PostmarkDomainsClient — manages Postmark Domain objects at the account level.
 *
 * Uses POSTMARK_ACCOUNT_TOKEN (account-level), not the server token.
 * Methods map to the Postmark Domains API:
 *   POST   /domains
 *   GET    /domains/{id}
 *   PUT    /domains/{id}/verifyDkim  → verifyDomainDKIM in SDK
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountClient, Errors } from 'postmark';
import type { Env } from '@ai-revenue-manager/shared';
import {
  PostmarkAuthError,
  PostmarkClientError,
  PostmarkNetworkError,
  PostmarkServerError,
} from './postmark-error.js';

export interface CreateDomainParams {
  /** Bare domain name, e.g. `acme.io`. */
  name: string;
  /** Optional subdomain for return-path bounce handling, e.g. `pm-bounces.acme.io`. */
  returnPathDomain?: string;
}

export interface DomainRecord {
  /** Postmark numeric Domain ID. */
  id: number;
  dkimHost: string;
  dkimTextValue: string;
  returnPathCNAMEValue: string;
  dkimVerified: boolean;
}

export interface VerifyDkimResult {
  dkimUpdateStatus: string;
  dkimVerified: boolean;
}

@Injectable()
export class PostmarkDomainsClient {
  private readonly logger = new Logger(PostmarkDomainsClient.name);
  private readonly client: AccountClient | null;

  constructor(private readonly config: ConfigService<Env, true>) {
    const token = this.config.get('POSTMARK_ACCOUNT_TOKEN' as keyof Env, { infer: true });
    if (!token) {
      this.logger.warn(
        'POSTMARK_ACCOUNT_TOKEN is not configured — PostmarkDomainsClient is disabled.',
      );
      this.client = null;
    } else {
      this.client = new AccountClient(String(token));
    }
  }

  async createDomain(params: CreateDomainParams): Promise<DomainRecord> {
    this.assertConfigured();
    try {
      const res = await this.client!.createDomain({
        Name: params.name,
        ReturnPathDomain: params.returnPathDomain,
      });
      this.logger.log({ domainId: res.ID, name: params.name }, 'Postmark domain created');
      return {
        id: res.ID,
        // Postmark returns DKIMHost/DKIMTextValue empty until the domain DKIM-verifies;
        // before then, the founder-facing values live in DKIMPendingHost/DKIMPendingTextValue.
        // Fall back so the wizard's DNS screen always has the right values to show.
        dkimHost: res.DKIMHost || res.DKIMPendingHost,
        dkimTextValue: res.DKIMTextValue || res.DKIMPendingTextValue,
        returnPathCNAMEValue: res.ReturnPathDomainCNAMEValue,
        dkimVerified: res.DKIMVerified,
      };
    } catch (err) {
      throw this.translateError(err);
    }
  }

  /**
   * Look up a Postmark domain by its lower-cased name. Used by
   * EmailDomainService.registerDomain to self-heal when Postmark already
   * has the domain (orphan from a prior project the local DB no longer
   * tracks) — we fetch the existing record instead of refusing to
   * register. Returns null when no domain on this Postmark account has
   * the given name.
   *
   * Postmark's account-token API doesn't have a direct
   * "domain by name" endpoint, so we page through getDomains(count,
   * offset) — typically a Postmark account holds <1k domains, so a
   * single 500-entry page is enough in practice. Bumping the pager
   * later is a one-line change.
   */
  async findDomainByName(name: string): Promise<DomainRecord | null> {
    this.assertConfigured();
    try {
      const res = await this.client!.getDomains({ count: 500, offset: 0 });
      const match = res.Domains.find((d) => d.Name.toLowerCase() === name.toLowerCase());
      if (!match) return null;
      // getDomains() returns the lightweight shape (no DKIM fields), so
      // re-fetch via getDomain(id) for the full record the founder needs.
      return this.getDomain(match.ID);
    } catch (err) {
      throw this.translateError(err);
    }
  }

  async getDomain(id: number): Promise<DomainRecord> {
    this.assertConfigured();
    try {
      const res = await this.client!.getDomain(id);
      return {
        id: res.ID,
        // Postmark returns DKIMHost/DKIMTextValue empty until the domain DKIM-verifies;
        // before then, the founder-facing values live in DKIMPendingHost/DKIMPendingTextValue.
        // Fall back so the wizard's DNS screen always has the right values to show.
        dkimHost: res.DKIMHost || res.DKIMPendingHost,
        dkimTextValue: res.DKIMTextValue || res.DKIMPendingTextValue,
        returnPathCNAMEValue: res.ReturnPathDomainCNAMEValue,
        dkimVerified: res.DKIMVerified,
      };
    } catch (err) {
      throw this.translateError(err);
    }
  }

  async verifyDkim(id: number): Promise<VerifyDkimResult> {
    this.assertConfigured();
    try {
      const res = await this.client!.verifyDomainDKIM(id);
      return {
        dkimUpdateStatus: res.DKIMUpdateStatus,
        dkimVerified: res.DKIMVerified,
      };
    } catch (err) {
      throw this.translateError(err);
    }
  }

  private assertConfigured(): void {
    if (!this.client) {
      throw new PostmarkAuthError(
        'PostmarkDomainsClient: POSTMARK_ACCOUNT_TOKEN is not configured.',
      );
    }
  }

  private translateError(err: unknown): Error {
    if (err instanceof Errors.InvalidAPIKeyError) {
      return new PostmarkAuthError(err.message);
    }
    if (
      err instanceof Errors.InternalServerError ||
      err instanceof Errors.ServiceUnavailablerError
    ) {
      return new PostmarkServerError(err.message, err.statusCode);
    }
    if (err instanceof Errors.HttpError) {
      return new PostmarkClientError(err.message, err.statusCode, err.code);
    }
    if (err instanceof Error) {
      return new PostmarkNetworkError(err.message, err);
    }
    return new PostmarkNetworkError(String(err));
  }
}
