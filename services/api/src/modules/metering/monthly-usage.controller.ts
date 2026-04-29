/**
 * MonthlyUsageController — analytics rollup endpoint.
 *
 * Route:
 *   GET /api/projects/:projectId/usage?yearMonth=YYYY-MM
 *
 * Auth:
 *   JwtAuthGuard is applied globally — all routes here are JWT-protected.
 *
 * Ownership:
 *   ProjectsService.getOwned() asserts that the project belongs to the requesting
 *   founder (throws 404 on miss — not 401/403).
 *
 * Response:
 *   Wrapped by EnvelopeInterceptor → { data: MonthlyUsageRollup }.
 */

import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { ProjectsService } from '../projects/projects.service.js';
import { MonthlyUsageService } from './monthly-usage.service.js';
import { GetUsageQueryDto } from './dto/get-usage-query.dto.js';

@Controller('projects/:projectId/usage')
export class MonthlyUsageController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly monthlyUsageService: MonthlyUsageService,
  ) {}

  @Get()
  async getRollup(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Query() q: GetUsageQueryDto,
  ) {
    // Ownership check — throws 404 if project not found or not owned by caller
    await this.projectsService.getOwned(founder.id, projectId);

    return this.monthlyUsageService.getRollup(projectId, q.yearMonth);
  }
}
