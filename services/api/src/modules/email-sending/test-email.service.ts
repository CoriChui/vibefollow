/**
 * TestEmailService — sends a test email to a recipient using the project's
 * registered Domain to determine From: address and MessageStream.
 *
 * Extracted from TestEmailController so both the HTTP endpoint and the
 * `af_send_test_email` chat tool can route through identical logic.
 *
 * The body is rendered through the project's default Template when one
 * exists (so the founder sees their actual brand-styled email), and falls
 * back to plain boilerplate otherwise (e.g. before brand capture has run).
 *
 * Security invariants:
 *  - NO EmailSendLog row is written (test sends bypass hallucination logging by convention).
 *  - RFC 8058 List-Unsubscribe headers ARE included (FAIL-CLOSED: applies to test sends).
 *  - Caller is responsible for project-ownership authorization.
 */

import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';
import { TemplateRendererService } from '../templates/template-renderer.service.js';
import { EMAIL_SENDER, type EmailSender, type EmailMessage } from './email-sender.port.js';
import { UnsubscribeTokenService } from './unsubscribe/unsubscribe-token.service.js';

export interface SendTestEmailInput {
  projectId: string;
  /** Recipient — defaults to founderEmail when omitted. */
  to?: string;
  /** Used as the default recipient when `to` is not provided. */
  founderEmail: string;
  /**
   * When provided, the override subject/html/text are used as the email body
   * instead of rendering the project's default template or boilerplate.
   * All other behaviour (From construction, List-Unsubscribe headers, sender
   * call) remains identical.
   */
  override?: { subject: string; html: string; text: string };
}

export interface SendTestEmailResult {
  ok: boolean;
  messageId?: string;
  error?: string;
}

@Injectable()
export class TestEmailService {
  private readonly logger = new Logger(TestEmailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailDomainService: EmailDomainService,
    private readonly unsubscribeTokenService: UnsubscribeTokenService,
    private readonly templateRenderer: TemplateRendererService,
    private readonly config: ConfigService<Env, true>,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
  ) {}

  async sendTest(input: SendTestEmailInput): Promise<SendTestEmailResult> {
    const { projectId, founderEmail } = input;

    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) {
      throw new BadRequestException({
        errors: [{ code: 'project_not_found', message: 'Project not found' }],
      });
    }

    const domain = await this.emailDomainService.getDomainForProject(projectId);
    if (!domain) {
      throw new BadRequestException({
        errors: [
          {
            code: 'domain_not_registered',
            message:
              'No email domain is registered for this project. ' +
              'Complete the domain setup in onboarding before sending a test email.',
          },
        ],
      });
    }

    const setting = await this.prisma.setting.findUnique({
      where: { projectId },
      select: { fromLocalPart: true },
    });
    const localpart = setting?.fromLocalPart ?? 'hello';

    let from: string;
    if (domain.dkimVerified) {
      from = `${localpart}@${domain.name}`;
    } else {
      const parentDomain = this.config.get('EMAIL_TRIAL_PARENT_DOMAIN', { infer: true });
      const slug = slugify(project.name);
      from = `${localpart}+${slug}@${parentDomain}`;
    }

    const toEmail = input.to ?? founderEmail;

    let unsubscribeUrl: string;
    try {
      unsubscribeUrl = this.unsubscribeTokenService.buildUnsubscribeUrl({
        projectId,
        email: toEmail.toLowerCase(),
        draftId: 'test-send',
        iat: Date.now(),
      });
    } catch (err) {
      this.logger.error({ projectId, err }, 'buildUnsubscribeUrl failed for test email');
      return { ok: false, error: `Cannot build unsubscribe URL: ${String(err)}` };
    }

    // When an explicit override is supplied (e.g. a starter-email sample send),
    // use that content directly. Otherwise render via the default template or
    // fall back to boilerplate so deliverability tests work pre-brand-capture.
    let subject: string;
    let html: string;
    let text: string;
    if (input.override) {
      ({ subject, html } = input.override);
      text = `${input.override.text}\n\n--\nDon't want these? Unsubscribe: ${unsubscribeUrl}`;
    } else {
      try {
        const rendered = await this.templateRenderer.compileDefaultForProject(projectId);
        if (rendered) {
          subject = rendered.subject;
          html = rendered.html;
          text = `${rendered.text}\n\n--\nDon't want these? Unsubscribe: ${unsubscribeUrl}`;
        } else {
          ({ subject, html, text } = buildBoilerplate(project.name, unsubscribeUrl));
        }
      } catch (err) {
        this.logger.warn(
          { projectId, err: String(err) },
          'compileDefaultForProject failed for test email — falling back to boilerplate',
        );
        ({ subject, html, text } = buildBoilerplate(project.name, unsubscribeUrl));
      }
    }

    const message: EmailMessage = {
      from,
      to: toEmail,
      subject,
      html,
      text,
      headers: {
        'List-Unsubscribe': `<${unsubscribeUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
      // triggerRule:'account_verification' routes this test-send
      // through the transactional `outbound` stream. Founders mailing
      // themselves to verify the domain works should not skew the
      // broadcast reputation pool.
      metadata: { projectId, triggerRule: 'account_verification' },
    };

    try {
      const result = await this.sender.send(message);
      this.logger.log(
        { projectId, to: toEmail, messageId: result.messageId },
        'Test email sent successfully',
      );
      return { ok: true, messageId: result.messageId };
    } catch (err) {
      this.logger.error({ projectId, to: toEmail, err }, 'Test email send failed');
      return { ok: false, error: String(err) };
    }
  }
}

function buildBoilerplate(
  projectName: string,
  unsubscribeUrl: string,
): { subject: string; html: string; text: string } {
  return {
    subject: `Test email from ${projectName}`,
    html: [
      `<p>This is a test email from <strong>${projectName}</strong>.</p>`,
      `<p>If you received this, your email domain is configured correctly.</p>`,
      `<p style="color:#888;font-size:12px;margin-top:24px">`,
      `Don't want these? <a href="${unsubscribeUrl}">Unsubscribe</a>`,
      `</p>`,
    ].join(''),
    text: [
      `This is a test email from ${projectName}.`,
      `If you received this, your email domain is configured correctly.`,
      ``,
      `--`,
      `Don't want these? Unsubscribe: ${unsubscribeUrl}`,
    ].join('\n'),
  };
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
}
