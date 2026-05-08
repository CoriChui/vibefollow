/**
 * TestEmailController — POST /api/projects/:id/settings/test-email
 *
 * Thin HTTP wrapper around TestEmailService. Both this endpoint and the
 * `af_send_test_email` chat tool route through TestEmailService for
 * consistent send semantics.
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
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { IsEmail, IsOptional } from 'class-validator';
import { PrismaService } from '../../database/prisma.service.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { TestEmailService } from './test-email.service.js';

class TestEmailBodyDto {
  @IsEmail()
  @IsOptional()
  to?: string;
}

@Controller('projects/:id/settings')
export class TestEmailController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly testEmailService: TestEmailService,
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

    try {
      return await this.testEmailService.sendTest({
        projectId,
        to: body.to,
        founderEmail: founder.email,
      });
    } catch (err) {
      // Re-throw NestJS exceptions; wrap others as bad-request.
      if (err instanceof BadRequestException) throw err;
      if (err instanceof NotFoundException) throw err;
      throw new BadRequestException({
        errors: [{ code: 'test_email_failed', message: String(err) }],
      });
    }
  }
}
