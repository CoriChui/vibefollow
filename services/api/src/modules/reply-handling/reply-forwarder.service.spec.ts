/**
 * Unit tests for ReplyForwarderService.
 *
 * Covers the four branches:
 *   1. Reply not found → no-op, returns forwarded:false
 *   2. Project has no settings.replyTo → skip
 *   3. Domain unverified → skip (FAIL-CLOSED — never send from unverified domain)
 *   4. Happy path → send via EmailSender, log entries, return forwarded:true
 */

/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
// Mock-call inspection requires reading `.calls[0][0]` whose type is `any[]`.
// File-level disable keeps the mock assertions readable.

import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../database/prisma.service.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';
import { EMAIL_SENDER, type EmailSender } from '../email-sending/email-sender.port.js';
import { ReplyForwarderService } from './reply-forwarder.service.js';

// Reference EmailSender so the import isn't flagged as unused (it documents the
// shape the mock must satisfy).
void (null as unknown as EmailSender);

describe('ReplyForwarderService', () => {
  let service: ReplyForwarderService;
  let prisma: { reply: { findUnique: jest.Mock } };
  let emailDomainService: { getDomainForProject: jest.Mock };
  let sender: { send: jest.Mock };

  beforeEach(async () => {
    prisma = { reply: { findUnique: jest.fn() } };
    emailDomainService = { getDomainForProject: jest.fn() };
    sender = { send: jest.fn().mockResolvedValue({ messageId: 'pm-msg-id-fake' }) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReplyForwarderService,
        { provide: PrismaService, useValue: prisma },
        { provide: EmailDomainService, useValue: emailDomainService },
        { provide: EMAIL_SENDER, useValue: sender },
      ],
    }).compile();

    service = module.get(ReplyForwarderService);
  });

  function makeReply(overrides: Partial<Record<string, unknown>> = {}) {
    return {
      id: 'reply-1',
      projectId: 'project-1',
      fromEmail: 'esme@example.com',
      subject: 'Re: your follow-up',
      bodyText: 'Sounds good, thanks!',
      bodyHtml: null,
      project: {
        id: 'project-1',
        setting: { replyTo: 'founder@example.com' },
      },
      ...overrides,
    };
  }

  function makeDomain(overrides: Partial<Record<string, unknown>> = {}) {
    return {
      id: 'domain-1',
      name: 'startclaw.ai',
      dkimVerified: true,
      ...overrides,
    };
  }

  it('returns reply_not_found when reply is missing', async () => {
    prisma.reply.findUnique.mockResolvedValue(null);
    const result = await service.forward('does-not-exist');
    expect(result).toEqual({ forwarded: false, reason: 'reply_not_found' });
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('skips when settings.replyTo is null', async () => {
    prisma.reply.findUnique.mockResolvedValue(
      makeReply({ project: { id: 'project-1', setting: { replyTo: null } } }),
    );
    const result = await service.forward('reply-1');
    expect(result).toEqual({ forwarded: false, reason: 'no_reply_to_configured' });
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('skips when domain is not DKIM-verified (FAIL-CLOSED)', async () => {
    prisma.reply.findUnique.mockResolvedValue(makeReply());
    emailDomainService.getDomainForProject.mockResolvedValue(makeDomain({ dkimVerified: false }));
    const result = await service.forward('reply-1');
    expect(result).toEqual({ forwarded: false, reason: 'domain_not_verified' });
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('skips when project has no domain at all', async () => {
    prisma.reply.findUnique.mockResolvedValue(makeReply());
    emailDomainService.getDomainForProject.mockResolvedValue(null);
    const result = await service.forward('reply-1');
    expect(result).toEqual({ forwarded: false, reason: 'domain_not_verified' });
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('forwards a reply with correct subject and From: address (happy path)', async () => {
    prisma.reply.findUnique.mockResolvedValue(makeReply());
    emailDomainService.getDomainForProject.mockResolvedValue(makeDomain());

    const result = await service.forward('reply-1');

    expect(result).toEqual({ forwarded: true });
    expect(sender.send).toHaveBeenCalledTimes(1);
    const msg = sender.send.mock.calls[0][0];
    expect(msg.to).toBe('founder@example.com');
    expect(msg.from).toBe('replies@startclaw.ai');
    expect(msg.replyTo).toBe('esme@example.com');
    expect(msg.subject).toBe('[Reply from esme@example.com] Re: your follow-up');
    expect(msg.text).toContain('esme@example.com replied to your follow-up');
    expect(msg.text).toContain('Sounds good, thanks!');
    expect(msg.metadata?.kind).toBe('reply_forward');
  });

  it('uses (no subject) when reply.subject is empty', async () => {
    prisma.reply.findUnique.mockResolvedValue(makeReply({ subject: '' }));
    emailDomainService.getDomainForProject.mockResolvedValue(makeDomain());

    await service.forward('reply-1');
    const msg = sender.send.mock.calls[0][0];
    expect(msg.subject).toBe('[Reply from esme@example.com] (no subject)');
  });

  it('returns send_failed and logs (does not throw) when sender rejects', async () => {
    prisma.reply.findUnique.mockResolvedValue(makeReply());
    emailDomainService.getDomainForProject.mockResolvedValue(makeDomain());
    sender.send.mockRejectedValueOnce(new Error('postmark 5xx'));

    const result = await service.forward('reply-1');
    expect(result).toEqual({ forwarded: false, reason: 'send_failed' });
  });
});
