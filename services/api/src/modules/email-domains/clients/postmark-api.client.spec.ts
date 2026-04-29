/**
 * PostmarkApiClient unit tests.
 *
 * The postmark SDK's ServerClient is mocked at the module level so no network
 * calls are made. Tests verify:
 *   - Correct request shape (MessageStream, Headers including List-Unsubscribe)
 *   - MessageID → SendEmailResult.messageId mapping
 *   - 422 InactiveRecipient surfaces as PostmarkInactiveRecipientError
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';

// Shared mock functions accessible from all tests.
const mockSendEmail = jest.fn();

// Mock the entire `postmark` module before importing the client under test.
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

  class ApiInputError extends HttpError {
    static ERROR_CODES = { inactiveRecipient: 406, invalidEmailRequest: 300 };
    constructor(msg: string, code = 406, statusCode = 422) {
      super(msg, code, statusCode);
      this.name = 'ApiInputError';
    }
  }

  class InactiveRecipientsError extends ApiInputError {
    recipients: string[];
    static inactiveRecipientsPatterns: RegExp[] = [];
    constructor(msg: string, code = 406, statusCode = 422) {
      super(msg, code, statusCode);
      this.name = 'InactiveRecipientsError';
      this.recipients = InactiveRecipientsError.parseInactiveRecipients(msg);
    }
    static parseInactiveRecipients(msg: string): string[] {
      const match = msg.match(/[\w.+-]+@[\w.-]+/g);
      return match ?? [];
    }
  }

  class InvalidEmailRequestError extends ApiInputError {
    constructor(msg: string, code = 300, statusCode = 422) {
      super(msg, code, statusCode);
      this.name = 'InvalidEmailRequestError';
    }
  }

  const Errors = {
    PostmarkError: PostmarkErrorBase,
    HttpError,
    InvalidAPIKeyError,
    InternalServerError,
    ServiceUnavailablerError,
    ApiInputError,
    InactiveRecipientsError,
    InvalidEmailRequestError,
  };

  const MockServerClient = jest.fn().mockImplementation(() => ({
    sendEmail: mockSendEmail,
  }));

  return { ServerClient: MockServerClient, AccountClient: jest.fn(), Errors, Models: {} };
});

import { PostmarkApiClient } from './postmark-api.client.js';
import { PostmarkInactiveRecipientError, PostmarkAuthError } from './postmark-error.js';

function makeConfigService(token = 'test-server-token') {
  return {
    get: jest.fn().mockReturnValue(token),
  } as unknown as ConfigService;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('PostmarkApiClient', () => {
  let client: PostmarkApiClient;

  beforeEach(async () => {
    mockSendEmail.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [PostmarkApiClient, { provide: ConfigService, useValue: makeConfigService() }],
    }).compile();

    client = module.get<PostmarkApiClient>(PostmarkApiClient);
  });

  // ── Case 1: Request shape ──────────────────────────────────────────────────

  it('sends with correct MessageStream and List-Unsubscribe header', async () => {
    mockSendEmail.mockResolvedValueOnce({
      MessageID: 'msg-uuid-abc',
      To: 'user@example.com',
      SubmittedAt: '2026-04-29T10:00:00Z',
    });

    const result = await client.sendEmail({
      from: 'hello@acme.io',
      to: 'user@example.com',
      subject: 'Welcome',
      htmlBody: '<p>Hi</p>',
      textBody: 'Hi',
      headers: {
        'List-Unsubscribe': '<https://example.com/unsub>',
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
      messageStream: 'outbound-acme',
    });

    expect(result.messageId).toBe('msg-uuid-abc');
    expect(result.to).toBe('user@example.com');
    expect(result.submittedAt).toBe('2026-04-29T10:00:00Z');

    const [sentPayload] = mockSendEmail.mock.calls[0] as [Record<string, unknown>];
    expect(sentPayload['MessageStream']).toBe('outbound-acme');

    const headers = sentPayload['Headers'] as Array<{ Name: string; Value: string }>;
    const listUnsub = headers.find((h) => h.Name === 'List-Unsubscribe');
    expect(listUnsub).toBeDefined();
    expect(listUnsub?.Value).toBe('<https://example.com/unsub>');
  });

  // ── Case 2: MessageID mapping ──────────────────────────────────────────────

  it('maps MessageID from Postmark response to SendEmailResult.messageId', async () => {
    const postmarkMessageId = 'deadbeef-1234-5678-abcd-ef0123456789';
    mockSendEmail.mockResolvedValueOnce({
      MessageID: postmarkMessageId,
      To: 'a@b.com',
      SubmittedAt: '2026-04-29T11:00:00Z',
    });

    const result = await client.sendEmail({
      from: 'noreply@example.com',
      to: 'a@b.com',
      subject: 'Test',
      htmlBody: '<p>test</p>',
      textBody: 'test',
    });

    expect(result.messageId).toBe(postmarkMessageId);
  });

  // ── Case 3: InactiveRecipient surfaces as typed error ─────────────────────

  it('surfaces 422 InactiveRecipient as PostmarkInactiveRecipientError', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Errors } = require('postmark') as {
      Errors: {
        InactiveRecipientsError: new (msg: string, code: number, statusCode: number) => Error;
      };
    };
    const inactiveErr = new Errors.InactiveRecipientsError(
      'Email address inactive@example.com is not active',
      406,
      422,
    );
    mockSendEmail.mockRejectedValueOnce(inactiveErr);

    await expect(
      client.sendEmail({
        from: 'hello@acme.io',
        to: 'inactive@example.com',
        subject: 'Hi',
        htmlBody: '<p>Hi</p>',
        textBody: 'Hi',
      }),
    ).rejects.toBeInstanceOf(PostmarkInactiveRecipientError);
  });

  // ── Case 4: Missing token throws PostmarkAuthError ─────────────────────────

  it('throws PostmarkAuthError if POSTMARK_SERVER_TOKEN is not configured', async () => {
    const noTokenConfig = makeConfigService('');

    const module: TestingModule = await Test.createTestingModule({
      providers: [PostmarkApiClient, { provide: ConfigService, useValue: noTokenConfig }],
    }).compile();

    const unconfiguredClient = module.get<PostmarkApiClient>(PostmarkApiClient);

    await expect(
      unconfiguredClient.sendEmail({
        from: 'a@b.com',
        to: 'x@y.com',
        subject: 'Test',
        htmlBody: '',
        textBody: '',
      }),
    ).rejects.toBeInstanceOf(PostmarkAuthError);
  });
});
