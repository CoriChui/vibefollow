/**
 * TestEmailController — POST /api/projects/:id/settings/test-email
 *
 * Sends a one-off SMTP test email directly to the authenticated founder's
 * email address using the project's configured SMTP credentials.
 *
 * This is a sanity-check path, NOT a hallucination-logged send:
 *  - NEVER writes an EmailSendLog row.
 *  - Bypasses the suppression gate.
 *  - Bypasses the unsubscribe flow.
 *
 * Auth:
 *  JwtAuthGuard is global (registered as APP_GUARD in AppModule). All routes
 *  here are JWT-protected by default.
 *
 * Ownership model:
 *  Loads the project and verifies project.founderId === currentFounder.id.
 *  Throws NotFoundException (NOT ForbiddenException) to avoid leaking existence.
 */

import {
  BadRequestException,
  Controller,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { SmtpTransportBuilder } from './smtp-transport-builder.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';

@Controller('projects/:id/settings')
export class TestEmailController {
  private readonly logger = new Logger(TestEmailController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly smtpBuilder: SmtpTransportBuilder,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Post('test-email')
  @HttpCode(200)
  async testEmail(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) projectId: string,
  ): Promise<{ ok: boolean; messageId?: string; error?: string }> {
    // Ownership check: throw NotFoundException regardless of whether the project
    // exists or belongs to a different founder (per CLAUDE.md convention).
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, founderId: founder.id },
      include: { setting: true },
    });

    if (!project) {
      throw new NotFoundException({ code: 'project_not_found', message: 'Project not found' });
    }

    const setting = project.setting;

    if (!setting?.smtpCredentialsEncrypted) {
      throw new BadRequestException({
        errors: [
          {
            code: 'smtp_not_configured',
            message:
              'No SMTP credentials are configured for this project. ' +
              'Set them in the project settings before sending a test email.',
          },
        ],
      });
    }

    let sender: ReturnType<SmtpTransportBuilder['build']>;
    try {
      sender = this.smtpBuilder.build({
        projectId: project.id,
        smtpCredentialsEncrypted: setting.smtpCredentialsEncrypted,
        updatedAt: setting.updatedAt,
      });
    } catch (err) {
      this.logger.error({ projectId, err }, 'Failed to build SMTP transport for test-email');
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to decrypt SMTP credentials',
      };
    }

    const fallback = this.config.get('EMAIL_FROM_FALLBACK', { infer: true });
    const from = setting.fromAddress ?? fallback ?? 'noreply@example.com';
    const to = founder.email;

    const html = `
      <h2>AI Revenue Manager — SMTP test</h2>
      <p>This is a test email sent from your configured SMTP credentials.</p>
      <p>If you received this, your SMTP setup is working correctly.</p>
      <p style="color:#888;font-size:12px;">Sent to: ${to}</p>
    `.trim();

    const text =
      'AI Revenue Manager — SMTP test\n\n' +
      'This is a test email sent from your configured SMTP credentials.\n' +
      'If you received this, your SMTP setup is working correctly.\n\n' +
      `Sent to: ${to}`;

    try {
      const result = await sender.send({
        to,
        from,
        subject: 'AI Revenue Manager — SMTP test',
        html,
        text,
        headers: {},
        metadata: { projectId: project.id },
      });

      this.logger.log({ projectId, to, messageId: result.messageId }, 'Test email sent');
      return { ok: true, messageId: result.messageId };
    } catch (err) {
      this.logger.error({ projectId, to, err }, 'Test email send failed');
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to send test email',
      };
    }
  }
}
