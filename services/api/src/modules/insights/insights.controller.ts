import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { InsightsService, type Insight } from './insights.service.js';

@Controller('projects/:projectId/insights')
export class InsightsController {
  constructor(
    private readonly insights: InsightsService,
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
}
