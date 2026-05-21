import { Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { InsightsService, type Insight } from './insights.service.js';
import { InsightsNarrationService } from './insights-narration.service.js';

@Controller('projects/:projectId/insights')
export class InsightsController {
  constructor(
    private readonly insights: InsightsService,
    private readonly narration: InsightsNarrationService,
    private readonly projects: ProjectsService,
  ) {}

  /**
   * GET /api/projects/:projectId/insights
   *
   * Returns the active insights for this project. The frontend filters out
   * any insights the founder has dismissed or snoozed in localStorage. The
   * backend itself is stateless on dismissal so the same query produces
   * deterministic output across browsers / devices.
   */
  @Get()
  async forProject(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: Insight[] }> {
    await this.projects.getOwned(founder.id, projectId);
    const data = await this.insights.forProject(projectId);
    return { data };
  }

  /**
   * POST /api/projects/:projectId/insights/refresh
   *
   * Force a fresh AI-narrated insights pass. Useful when the founder
   * wants up-to-the-moment observations rather than waiting for the
   * hourly cron. Rate-limiting / cost-protection is handled by the
   * narration service's 90-min TTL (no protection needed in the
   * controller for v1 — the founder has to actively click refresh).
   */
  @Post('refresh')
  async refresh(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: { refreshed: number } }> {
    await this.projects.getOwned(founder.id, projectId);
    const { count } = await this.narration.refreshForProject(projectId);
    return { data: { refreshed: count } };
  }
}
