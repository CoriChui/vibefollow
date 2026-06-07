/**
 * OnboardingStarterController
 *
 * Exposes starter-email rows for a project so the frontend can render
 * the onboarding review step.
 *
 * All routes are JWT-protected via the global APP_GUARD.
 * Ownership is enforced by ProjectsService.getOwned (throws 404 on mismatch).
 *
 * Routes:
 *   GET  /api/projects/:projectId/onboarding/starter-emails
 *     — Return the 3 starter-email rows (one per moment) ordered by moment,
 *       with their current streaming status.
 *   POST /api/projects/:projectId/onboarding/send-sample
 *     — Render the stored starter email for the given moment and send it to
 *       the authenticated founder's own email via TestEmailService (trial
 *       address, no DKIM required).
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { ProjectsService } from '../projects/projects.service.js';
import { StarterEmailService } from './starter-email.service.js';
import { TestEmailService, type SendTestEmailResult } from '../email-sending/test-email.service.js';
import { ZodValidationPipe } from '../../common/zod/zod-validation.pipe.js';
import { SendSampleSchema, type SendSampleDto } from './dto/send-sample.dto.js';
import { fillSamplePlaceholders } from './fill-sample-placeholders.js';

export interface StarterEmailListItemDto {
  id: string;
  moment: string;
  status: string;
  subjectSamples: string[];
  html: string;
  text: string;
  isFallback: boolean;
}

@Controller('projects/:projectId/onboarding')
export class OnboardingStarterController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly starterEmailService: StarterEmailService,
    private readonly testEmailService: TestEmailService,
  ) {}

  /**
   * GET /api/projects/:projectId/onboarding/starter-emails
   *
   * Returns `{ items }` — one entry per moment — with status and rendered content.
   */
  @Get('starter-emails')
  async listStarterEmails(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: { items: StarterEmailListItemDto[] } }> {
    await this.projectsService.getOwned(founder.id, projectId);

    const rows = await this.starterEmailService.list(projectId);

    const items: StarterEmailListItemDto[] = rows.map((r) => ({
      id: r.id,
      moment: r.moment,
      status: r.status,
      subjectSamples: r.subjectSamples as string[],
      html: r.html,
      text: r.text,
      isFallback: r.isFallback,
    }));

    return { data: { items } };
  }

  /**
   * POST /api/projects/:projectId/onboarding/send-sample
   *
   * Fetches the stored starter email for the given moment and sends it to the
   * authenticated founder's email address via TestEmailService (trial subdomain,
   * no DKIM verification required). Returns `{ ok, messageId }`.
   */
  @Post('send-sample')
  @HttpCode(200)
  async sendSample(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body(new ZodValidationPipe(SendSampleSchema)) dto: SendSampleDto,
  ): Promise<{ data: SendTestEmailResult }> {
    await this.projectsService.getOwned(founder.id, projectId);

    const row = await this.starterEmailService.getByMoment(projectId, dto.moment);
    // Refuse to send a missing or not-yet-ready starter email. `z.enum` already
    // rejected invalid moments, so a valid-moment-but-no-content case is treated
    // as "not found / not ready" (404) — never email a blank subject/html.
    if (!row || row.status !== 'ready' || row.html === '') {
      throw new NotFoundException({
        errors: [
          {
            code: 'starter_email_not_ready',
            message: 'Starter email for this moment is not ready yet.',
          },
        ],
      });
    }

    // `status === 'ready'` is only set alongside real content, so the first
    // subjectSamples entry is guaranteed populated for ready rows.
    const subjectSamples = row.subjectSamples as string[];
    const subject = subjectSamples[0];

    // Stored starter content carries raw personalization tokens
    // ({{first_name}} etc. — the reveal preview fills them client-side).
    // Fill with the founder's own name before sending so no literal token
    // reaches a real inbox.
    const fill = (s: string) => fillSamplePlaceholders(s, founder.name);

    const result = await this.testEmailService.sendTest({
      projectId,
      founderEmail: founder.email,
      override: { subject: fill(subject), html: fill(row.html), text: fill(row.text) },
    });

    return { data: result };
  }
}
