import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import {
  BenchmarksService,
  type BenchmarkRange,
  type BenchmarksResult,
} from './benchmarks.service.js';
import { GetBenchmarksQueryDto } from './dto/get-benchmarks.query.dto.js';

@Controller('projects/:projectId/benchmarks')
export class BenchmarksController {
  constructor(
    private readonly benchmarks: BenchmarksService,
    private readonly projects: ProjectsService,
  ) {}

  /**
   * GET /api/projects/:projectId/benchmarks?range=mtd|7d|30d|90d
   *
   * Returns deliverability, engagement (open/click/reply), and conversion
   * metrics for the given time range. Defaults to `30d`. Used by the
   * BenchmarksStrip on `/projects/queue`.
   */
  @Get()
  async forProject(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query() query: GetBenchmarksQueryDto,
  ): Promise<{ data: BenchmarksResult }> {
    await this.projects.getOwned(founder.id, projectId);
    const range: BenchmarkRange = query.range ?? '30d';
    const result = await this.benchmarks.forProject(projectId, range);
    return { data: result };
  }
}
