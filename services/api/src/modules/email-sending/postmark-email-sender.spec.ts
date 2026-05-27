/**
 * PostmarkEmailSender — stream-selection coverage.
 *
 * Phase 1 of the Tier-1 deliverability work moved stream selection out
 * of the sender (which hardcoded `outbound`) and into the
 * `selectPostmarkStream` helper. These tests pin the wiring:
 *   - triggerRule=welcome           → broadcast stream
 *   - triggerRule=payment_failed    → outbound
 *   - triggerRule=undefined         → broadcast (safe default)
 *   - custom broadcast stream name  → honored from env config
 *
 * The unit-level mapping tests live in postmark-stream-selector.spec.ts;
 * this file confirms the sender actually passes the selected name
 * through to PostmarkApiClient.sendEmail.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PostmarkEmailSender } from './postmark-email-sender.js';
import { PostmarkApiClient } from '../email-domains/clients/postmark-api.client.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';
import type { EmailMessage } from './email-sender.port.js';

function baseMessage(overrides?: Partial<EmailMessage>): EmailMessage {
  return {
    to: 'recipient@example.com',
    from: 'no-reply@vibefollow.com',
    subject: 'Subject',
    html: '<p>hi</p>',
    text: 'hi',
    headers: {},
    metadata: { projectId: 'p-1', idempotencyKey: 'draft-d1' },
    ...overrides,
  };
}

describe('PostmarkEmailSender — stream selection', () => {
  let sender: PostmarkEmailSender;
  let mockSendEmail: jest.Mock;
  let configGet: jest.Mock;

  async function build(broadcastStream: string) {
    mockSendEmail = jest.fn().mockResolvedValue({ messageId: 'msg-123' });
    configGet = jest.fn().mockImplementation((key: string) => {
      if (key === 'POSTMARK_BROADCAST_STREAM') return broadcastStream;
      return undefined;
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PostmarkEmailSender,
        {
          provide: PostmarkApiClient,
          useValue: { sendEmail: mockSendEmail },
        },
        {
          provide: EmailDomainService,
          useValue: { getDomainForProject: jest.fn() },
        },
        {
          provide: ConfigService,
          useValue: { get: configGet },
        },
      ],
    }).compile();

    sender = module.get(PostmarkEmailSender);
  }

  it('routes welcome trigger to the broadcast stream', async () => {
    await build('broadcast');
    await sender.send(baseMessage({ metadata: { triggerRule: 'welcome', projectId: 'p-1' } }));
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ messageStream: 'broadcast' }),
    );
  });

  it('routes payment_failed (dunning) to the transactional outbound stream', async () => {
    await build('broadcast');
    await sender.send(
      baseMessage({ metadata: { triggerRule: 'payment_failed', projectId: 'p-1' } }),
    );
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ messageStream: 'outbound' }),
    );
  });

  it('routes onboarding_stall to broadcast', async () => {
    await build('broadcast');
    await sender.send(
      baseMessage({ metadata: { triggerRule: 'onboarding_stall', projectId: 'p-1' } }),
    );
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ messageStream: 'broadcast' }),
    );
  });

  it('defaults to broadcast when triggerRule is missing', async () => {
    await build('broadcast');
    await sender.send(baseMessage({ metadata: { projectId: 'p-1' } }));
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ messageStream: 'broadcast' }),
    );
  });

  it('honors a per-project broadcast stream name from env config', async () => {
    await build('broadcast-vibeseo');
    await sender.send(baseMessage({ metadata: { triggerRule: 'welcome', projectId: 'p-1' } }));
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ messageStream: 'broadcast-vibeseo' }),
    );
  });

  it('routes reply-draft sends back to outbound (1:1 transactional)', async () => {
    await build('broadcast');
    await sender.send(baseMessage({ metadata: { triggerRule: 'reply', projectId: 'p-1' } }));
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ messageStream: 'outbound' }),
    );
  });
});
