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
 *   GET /api/projects/:projectId/onboarding/starter-emails
 *     — Return the 3 starter-email rows (one per moment) ordered by moment,
 *       with their current streaming status.
 */

import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { ProjectsService } from '../projects/projects.service.js';
import { StarterEmailService } from './starter-email.service.js';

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
}
