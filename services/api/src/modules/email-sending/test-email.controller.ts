/**
 * TestEmailController — POST /api/projects/:id/settings/test-email
 *
 * INTERIM STATE (after migration 0013, before task email-domains-module-and-sender-swap):
 * smtp_credentials_encrypted and from_address have been removed from the settings table.
 * This controller now always returns domain_not_registered until the full rewrite in
 * task email-domains-module-and-sender-swap replaces it with Domain-aware logic.
 *
 * Auth:
 *  JwtAuthGuard is global (registered as APP_GUARD in AppModule). All routes
 *  here are JWT-protected by default.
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
import { PrismaService } from '../../database/prisma.service.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';

@Controller('projects/:id/settings')
export class TestEmailController {
  private readonly logger = new Logger(TestEmailController.name);

  constructor(private readonly prisma: PrismaService) {}

  @Post('test-email')
  @HttpCode(200)
  async testEmail(
    @CurrentFounder() _founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) projectId: string,
  ): Promise<{ ok: boolean; messageId?: string; error?: string }> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, founderId: _founder.id },
    });

    if (!project) {
      throw new NotFoundException({ code: 'project_not_found', message: 'Project not found' });
    }

    // smtp_credentials_encrypted removed in migration 0013.
    // Full domain-aware test-email logic is implemented in task email-domains-module-and-sender-swap.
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
}
