/**
 * PostmarkDomainsClient unit tests.
 *
 * The postmark SDK's AccountClient is mocked at the module level.
 * Tests verify:
 *   - createDomain returns DKIM* fields from the SDK response.
 *   - getDomain parses DKIMVerified / DKIMHost / DKIMTextValue / ReturnPathDomainCNAMEValue.
 *   - verifyDkim returns DKIMUpdateStatus.
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';

const mockCreateDomain = jest.fn();
const mockGetDomain = jest.fn();
const mockVerifyDomainDKIM = jest.fn();

jest.mock('postmark', () => {
  class PostmarkErrorBase extends Error {
    code: number;
    statusCode: number;
    constructor(msg: string, code = 0, statusCode = 500) {
      super(msg);
      this.name = 'PostmarkError';
      this.code = code;
      this.statusCode = statusCode;
    }
  }

  class HttpError extends PostmarkErrorBase {
    constructor(msg: string, code = 0, statusCode = 500) {
      super(msg, code, statusCode);
      this.name = 'HttpError';
    }
  }

  class InvalidAPIKeyError extends HttpError {
    constructor(msg: string) {
      super(msg, 10, 401);
      this.name = 'InvalidAPIKeyError';
    }
  }

  class InternalServerError extends HttpError {
    constructor(msg: string) {
      super(msg, 500, 500);
      this.name = 'InternalServerError';
    }
  }

  class ServiceUnavailablerError extends HttpError {
    constructor(msg: string) {
      super(msg, 503, 503);
      this.name = 'ServiceUnavailablerError';
    }
  }

  class InactiveRecipientsError extends HttpError {
    recipients: string[];
    constructor(msg: string) {
      super(msg, 406, 422);
      this.name = 'InactiveRecipientsError';
      this.recipients = [];
    }
  }

  const Errors = {
    PostmarkError: PostmarkErrorBase,
    HttpError,
    InvalidAPIKeyError,
    InternalServerError,
    ServiceUnavailablerError,
    InactiveRecipientsError,
  };

  const MockAccountClient = jest.fn().mockImplementation(() => ({
    createDomain: mockCreateDomain,
    getDomain: mockGetDomain,
    verifyDomainDKIM: mockVerifyDomainDKIM,
  }));

  return { ServerClient: jest.fn(), AccountClient: MockAccountClient, Errors, Models: {} };
});

import { PostmarkDomainsClient } from './postmark-domains.client.js';
import { PostmarkAuthError } from './postmark-error.js';

function makeConfigService(token = 'test-account-token') {
  return {
    get: jest.fn().mockReturnValue(token),
  } as unknown as ConfigService;
}

function makeDomainDetailsResponse(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    ID: 12345,
    Name: 'acme.io',
    SPFVerified: false,
    DKIMVerified: false,
    WeakDKIM: false,
    ReturnPathDomainVerified: false,
    SPFHost: '',
    SPFTextValue: '',
    DKIMHost: 'pm._domainkey.acme.io',
    DKIMTextValue: 'k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA...',
    DKIMPendingHost: '',
    DKIMPendingTextValue: '',
    DKIMRevokedHost: '',
    DKIMRevokedTextValue: '',
    SafeToRemoveRevokedKeyFromDNS: false,
    DKIMUpdateStatus: 'Pending',
    ReturnPathDomain: 'pm-bounces.acme.io',
    ReturnPathDomainCNAMEValue: 'pm.mtasv.net',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('PostmarkDomainsClient', () => {
  let client: PostmarkDomainsClient;

  beforeEach(async () => {
    mockCreateDomain.mockReset();
    mockGetDomain.mockReset();
    mockVerifyDomainDKIM.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [PostmarkDomainsClient, { provide: ConfigService, useValue: makeConfigService() }],
    }).compile();

    client = module.get<PostmarkDomainsClient>(PostmarkDomainsClient);
  });

  // ── Case 1: createDomain returns DKIM* fields ──────────────────────────────

  it('createDomain returns dkimHost, dkimTextValue, returnPathCNAMEValue, dkimVerified=false', async () => {
    mockCreateDomain.mockResolvedValueOnce(makeDomainDetailsResponse());

    const result = await client.createDomain({
      name: 'acme.io',
      returnPathDomain: 'pm-bounces.acme.io',
    });

    expect(result.id).toBe(12345);
    expect(result.dkimHost).toBe('pm._domainkey.acme.io');
    expect(result.dkimTextValue).toBe('k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA...');
    expect(result.returnPathCNAMEValue).toBe('pm.mtasv.net');
    expect(result.dkimVerified).toBe(false);

    expect(mockCreateDomain).toHaveBeenCalledWith({
      Name: 'acme.io',
      ReturnPathDomain: 'pm-bounces.acme.io',
    });
  });

  // ── Case 2: getDomain parses status fields ─────────────────────────────────

  it('getDomain parses DKIMVerified, DKIMHost, DKIMTextValue, ReturnPathDomainCNAMEValue', async () => {
    mockGetDomain.mockResolvedValueOnce(
      makeDomainDetailsResponse({ DKIMVerified: true, DKIMUpdateStatus: 'Verified' }),
    );

    const result = await client.getDomain(12345);

    expect(result.dkimVerified).toBe(true);
    expect(result.dkimHost).toBe('pm._domainkey.acme.io');
    expect(result.dkimTextValue).toBe('k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA...');
    expect(result.returnPathCNAMEValue).toBe('pm.mtasv.net');
  });

  // ── Case 3: verifyDkim returns DKIMUpdateStatus ────────────────────────────

  it('verifyDkim returns dkimUpdateStatus and dkimVerified', async () => {
    mockVerifyDomainDKIM.mockResolvedValueOnce(
      makeDomainDetailsResponse({ DKIMVerified: true, DKIMUpdateStatus: 'Verified' }),
    );

    const result = await client.verifyDkim(12345);

    expect(result.dkimUpdateStatus).toBe('Verified');
    expect(result.dkimVerified).toBe(true);
    expect(mockVerifyDomainDKIM).toHaveBeenCalledWith(12345);
  });

  // ── Case 4: Missing token throws PostmarkAuthError ─────────────────────────

  it('throws PostmarkAuthError if POSTMARK_ACCOUNT_TOKEN is not configured', async () => {
    const noTokenConfig = makeConfigService('');

    const module: TestingModule = await Test.createTestingModule({
      providers: [PostmarkDomainsClient, { provide: ConfigService, useValue: noTokenConfig }],
    }).compile();

    const unconfiguredClient = module.get<PostmarkDomainsClient>(PostmarkDomainsClient);

    await expect(unconfiguredClient.createDomain({ name: 'test.com' })).rejects.toBeInstanceOf(
      PostmarkAuthError,
    );
  });
});
