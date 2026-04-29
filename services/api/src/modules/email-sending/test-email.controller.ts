/**
 * TestEmailController — POST /api/projects/:id/settings/test-email
 *
 * Sends a test email to the founder (or a specified address) using the project's
 * registered Domain to determine From: address and MessageStream:
 *
 *   - dkimVerified === true    → verified domain path
 *                                from: hello@<domain.name>
 *                                MessageStream: 'outbound'
 *   - transientSendActive === true (DNS propagation phase)
 *                             → trial subdomain path
 *                                from: hello@<project-slug>.<POSTMARK_TRIAL_PARENT_DOMAIN>
 *                                MessageStream: 'outbound'
 *   - no Domain row           → 400 domain_not_registered
 *   - dkimVerified=false AND transientSendActive=false → 400 domain_not_active
 *
 * Security invariants:
 *   - NO EmailSendLog row is written (test sends bypass hallucination logging by convention).
 *   - RFC 8058 List-Unsubscribe headers ARE included (FAIL-CLOSED: applies to test sends).
 *   - EmailMessage is built manually with the From derived from Domain; not via
 *     the AI engine / EmailRendererService render path.
 *
 * Auth:
 *   JwtAuthGuard is global (registered as APP_GUARD in AppModule). All routes
 *   here are JWT-protected by default.
 */

import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Inject,
  Logger,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { IsEmail, IsOptional } from 'class-validator';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { EMAIL_SENDER, type EmailSender, type EmailMessage } from './email-sender.port.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';
import { UnsubscribeTokenService } from './unsubscribe/unsubscribe-token.service.js';

class TestEmailBodyDto {
  @IsEmail()
  @IsOptional()
  to?: string;
}

@Controller('projects/:id/settings')
export class TestEmailController {
  private readonly logger = new Logger(TestEmailController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailDomainService: EmailDomainService,
    private readonly unsubscribeTokenService: UnsubscribeTokenService,
    private readonly config: ConfigService<Env, true>,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
  ) {}

  @Post('test-email')
  @HttpCode(200)
  async testEmail(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) projectId: string,
    @Body() body: TestEmailBodyDto,
  ): Promise<{ ok: boolean; messageId?: string; error?: string }> {
    // Verify project ownership.
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, founderId: founder.id },
    });

    if (!project) {
      throw new NotFoundException({ code: 'project_not_found', message: 'Project not found' });
    }

    // Look up the Domain for this project.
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

    // Determine From: address based on domain state.
    let from: string;
    if (domain.dkimVerified) {
      from = `hello@${domain.name}`;
    } else if (domain.transientSendActive) {
      const parentDomain = this.config.get('POSTMARK_TRIAL_PARENT_DOMAIN', { infer: true });
      const slug = this.slugify(project.name);
      from = `hello@${slug}.${parentDomain}`;
    } else {
      throw new BadRequestException({
        errors: [
          {
            code: 'domain_not_active',
            message:
              'The email domain is registered but not yet active (DKIM not verified and trial send is inactive). ' +
              'Please wait for DNS propagation to complete.',
          },
        ],
      });
    }

    // Determine recipient — defaults to the founder's own email.
    const toEmail = body.to ?? founder.email;

    // Build RFC 8058 unsubscribe headers (FAIL-CLOSED: required even for test sends).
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

    const message: EmailMessage = {
      from,
      to: toEmail,
      subject: `Test email from ${project.name}`,
      html: [
        `<p>This is a test email from <strong>${project.name}</strong>.</p>`,
        `<p>If you received this, your email domain is configured correctly.</p>`,
        `<p style="color:#888;font-size:12px;margin-top:24px">`,
        `Don't want these? <a href="${unsubscribeUrl}">Unsubscribe</a>`,
        `</p>`,
      ].join(''),
      text: [
        `This is a test email from ${project.name}.`,
        `If you received this, your email domain is configured correctly.`,
        ``,
        `--`,
        `Don't want these? Unsubscribe: ${unsubscribeUrl}`,
      ].join('\n'),
      headers: {
        'List-Unsubscribe': `<${unsubscribeUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
      metadata: { projectId },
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

  private slugify(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50);
  }
}
