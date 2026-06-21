/**
 * Pin test for the duplicate-unsubscribe bug (Email Render Quality Phase 1,
 * Bug ③).
 *
 * The duplication is NOT produced by our render pipeline — a render-only
 * count of our HTML is exactly one. It is injected by Postmark: every
 * message sent through a BROADCAST message stream gets an auto-appended
 * unsubscribe footer link unless the body already contains the
 * `{{{ pm:unsubscribe }}}` placeholder. VibeSEO's lifecycle mail goes
 * through the broadcast stream, so the recipient saw our brand-footer
 * "Unsubscribe" AND Postmark's auto-appended "Unsubscribe" — two links.
 * (Confirmed against a real sent message via the Postmark Messages API:
 *  one `…/api/u/<token>` link from us + one `…pstmrk.it/…/unsubscribe`
 *  link auto-appended by Postmark.)
 *
 * Fix: on broadcast sends, the sender swaps our footer's unsubscribe URL
 * (sourced from the List-Unsubscribe header) for `{{{ pm:unsubscribe }}}`,
 * so Postmark renders exactly ONE link at our footer's position and
 * suppresses its auto-append. On the transactional `outbound` stream
 * (reply-draft sends, onboarding test sends) Postmark does NOT auto-append
 * and the placeholder is not guaranteed to be processed, so we leave our
 * real token URL untouched.
 *
 * The RFC 8058 List-Unsubscribe header is always preserved verbatim — it
 * is independent of the body link.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PostmarkEmailSender } from './postmark-email-sender.js';
import { PostmarkApiClient } from '../email-domains/clients/postmark-api.client.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';
import type { EmailMessage } from './email-sender.port.js';

const REAL_UNSUB_URL = 'https://app.vibefollow.com/api/u/abc.def?x=1&y=2';

// A footer fragment shaped like what renderBrandFooter emits: the
// unsubscribe URL appears HTML-attribute-escaped inside an href.
function footerHtml(): string {
  const escaped = REAL_UNSUB_URL.replace(/&/g, '&amp;');
  return (
    `<div>This email was sent to igor@x.com. ` +
    `<a href="${escaped}" style="color:#888;text-decoration:underline;">Unsubscribe</a></div>`
  );
}

function footerText(): string {
  return `\n--\nThis email was sent to igor@x.com.\nUnsubscribe: ${REAL_UNSUB_URL}\n`;
}

interface SentEmail {
  htmlBody: string;
  textBody: string;
  headers: Record<string, string>;
}

/** Type the first argument PostmarkApiClient.sendEmail was called with. */
function firstCallArg(mock: jest.Mock): SentEmail {
  const calls = mock.mock.calls as unknown[][];
  return calls[0][0] as SentEmail;
}

function message(triggerRule: string): EmailMessage {
  return {
    to: 'igor@x.com',
    from: 'hello@x.com',
    subject: 'Welcome',
    html: `<p>Body</p>${footerHtml()}`,
    text: `Body${footerText()}`,
    headers: {
      'List-Unsubscribe': `<${REAL_UNSUB_URL}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
    metadata: { projectId: 'p-1', triggerRule },
  };
}

describe('PostmarkEmailSender — single unsubscribe on broadcast', () => {
  let sender: PostmarkEmailSender;
  let mockSendEmail: jest.Mock;

  async function build(): Promise<void> {
    mockSendEmail = jest.fn().mockResolvedValue({ messageId: 'msg-123' });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PostmarkEmailSender,
        { provide: PostmarkApiClient, useValue: { sendEmail: mockSendEmail } },
        { provide: EmailDomainService, useValue: { getDomainForProject: jest.fn() } },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => (key === 'POSTMARK_BROADCAST_STREAM' ? 'broadcast' : undefined),
          },
        },
      ],
    }).compile();
    sender = module.get(PostmarkEmailSender);
  }

  it('broadcast send: swaps the footer unsubscribe link for the Postmark placeholder (exactly one)', async () => {
    await build();
    await sender.send(message('welcome'));

    const sent = firstCallArg(mockSendEmail);

    // Postmark injects exactly one link at the placeholder and will NOT
    // auto-append a second footer because the placeholder is present.
    expect(sent.htmlBody).toContain('href="{{{ pm:unsubscribe }}}"');
    // Our real token URL must NOT remain in the body (neither raw nor the
    // HTML-attribute-escaped form), else it'd be a second separate link.
    expect(sent.htmlBody).not.toContain(REAL_UNSUB_URL);
    expect(sent.htmlBody).not.toContain(REAL_UNSUB_URL.replace(/&/g, '&amp;'));
    // The visible "Unsubscribe" anchor text survives — exactly one of it.
    expect((sent.htmlBody.match(/>Unsubscribe</g) ?? []).length).toBe(1);

    // Text part: the placeholder replaces our token URL so Postmark doesn't
    // append a second text-mode unsubscribe line.
    expect(sent.textBody).toContain('{{{ pm:unsubscribe }}}');
    expect(sent.textBody).not.toContain(REAL_UNSUB_URL);
  });

  it('transactional (outbound) send: leaves the real token unsubscribe URL untouched', async () => {
    await build();
    await sender.send(message('reply'));

    const sent = firstCallArg(mockSendEmail);

    // No broadcast auto-append on outbound → keep our own RFC 8058 link.
    expect(sent.htmlBody).toContain(REAL_UNSUB_URL.replace(/&/g, '&amp;'));
    expect(sent.htmlBody).not.toContain('{{{ pm:unsubscribe }}}');
    expect(sent.textBody).toContain(REAL_UNSUB_URL);
  });

  it('always preserves the RFC 8058 List-Unsubscribe header verbatim', async () => {
    await build();
    await sender.send(message('welcome'));
    const sent = firstCallArg(mockSendEmail);
    expect(sent.headers['List-Unsubscribe']).toBe(`<${REAL_UNSUB_URL}>`);
    expect(sent.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });
});
