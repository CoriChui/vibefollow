/**
 * PostmarkSignaturesClient unit tests.
 *
 * The postmark SDK's AccountClient is mocked at the module level.
 * Tests verify:
 *   - createSignature under `*.send.aifollowups.com` parent domain
 *   - deleteSignature returns void (no error on success)
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';

const mockCreateSenderSignature = jest.fn();
const mockDeleteSenderSignature = jest.fn();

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
    createSenderSignature: mockCreateSenderSignature,
    deleteSenderSignature: mockDeleteSenderSignature,
  }));

  return { ServerClient: jest.fn(), AccountClient: MockAccountClient, Errors, Models: {} };
});

import { PostmarkSignaturesClient } from './postmark-signatures.client.js';
import { PostmarkAuthError } from './postmark-error.js';

function makeConfigService(token = 'test-account-token') {
  return {
    get: jest.fn().mockReturnValue(token),
  } as unknown as ConfigService;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('PostmarkSignaturesClient', () => {
  let client: PostmarkSignaturesClient;

  beforeEach(async () => {
    mockCreateSenderSignature.mockReset();
    mockDeleteSenderSignature.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PostmarkSignaturesClient,
        { provide: ConfigService, useValue: makeConfigService() },
      ],
    }).compile();

    client = module.get<PostmarkSignaturesClient>(PostmarkSignaturesClient);
  });

  // ── Case 1: createSignature under *.send.aifollowups.com ──────────────────

  it('createSignature under *.send.aifollowups.com parent returns id, fromEmail, confirmed', async () => {
    mockCreateSenderSignature.mockResolvedValueOnce({
      ID: 42,
      Name: 'Acme Project',
      Confirmed: true,
      Domain: 'acme.send.aifollowups.com',
      EmailAddress: 'hello@acme.send.aifollowups.com',
      ReplyToEmailAddress: '',
      DKIMVerified: true,
      SPFVerified: true,
      WeakDKIM: false,
      ReturnPathDomainVerified: false,
      SPFHost: '',
      SPFTextValue: '',
      DKIMHost: '',
      DKIMTextValue: '',
      DKIMPendingHost: '',
      DKIMPendingTextValue: '',
      DKIMRevokedHost: '',
      DKIMRevokedTextValue: '',
      SafeToRemoveRevokedKeyFromDNS: false,
      DKIMUpdateStatus: 'Verified',
      ReturnPathDomain: '',
      ReturnPathDomainCNAMEValue: '',
      ConfirmationPersonalNote: '',
    });

    const result = await client.createSignature({
      fromEmail: 'hello@acme.send.aifollowups.com',
      name: 'Acme Project',
    });

    expect(result.id).toBe(42);
    expect(result.fromEmail).toBe('hello@acme.send.aifollowups.com');
    expect(result.confirmed).toBe(true);

    // Verify the fromEmail domain includes send.aifollowups.com parent.
    expect(result.fromEmail).toContain('send.aifollowups.com');

    expect(mockCreateSenderSignature).toHaveBeenCalledWith({
      Name: 'Acme Project',
      FromEmail: 'hello@acme.send.aifollowups.com',
      ReplyToEmail: undefined,
    });
  });

  // ── Case 2: deleteSignature returns void ──────────────────────────────────

  it('deleteSignature calls SDK with the numeric ID and returns void', async () => {
    mockDeleteSenderSignature.mockResolvedValueOnce({
      Message: 'Signature 42 removed.',
      ErrorCode: 0,
    });

    const result = await client.deleteSignature(42);

    expect(result).toBeUndefined();
    expect(mockDeleteSenderSignature).toHaveBeenCalledWith(42);
  });

  // ── Case 3: Missing token throws PostmarkAuthError ─────────────────────────

  it('throws PostmarkAuthError if POSTMARK_ACCOUNT_TOKEN is not configured', async () => {
    const noTokenConfig = makeConfigService('');

    const module: TestingModule = await Test.createTestingModule({
      providers: [PostmarkSignaturesClient, { provide: ConfigService, useValue: noTokenConfig }],
    }).compile();

    const unconfiguredClient = module.get<PostmarkSignaturesClient>(PostmarkSignaturesClient);

    await expect(
      unconfiguredClient.createSignature({ fromEmail: 'a@b.com', name: 'Test' }),
    ).rejects.toBeInstanceOf(PostmarkAuthError);
  });
});
