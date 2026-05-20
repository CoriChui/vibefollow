import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import {
  BenchmarksService,
  type BenchmarkRange,
  type BenchmarksByStrategyResult,
  type BenchmarksResult,
  type CostSummary,
  type SubjectAbSummary,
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

  /**
   * GET /api/projects/:projectId/benchmarks/by-strategy?range=mtd|7d|30d|90d
   *
   * Phase-3 A/B split. Returns the standard BenchmarksResult per
   * `generation_strategy` value (per_user_sonnet, per_user_haiku, cohort_only,
   * cohort_with_opener). Used by the strategy-comparison admin page.
   */
  @Get('by-strategy')
  async byStrategyForProject(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query() query: GetBenchmarksQueryDto,
  ): Promise<{ data: BenchmarksByStrategyResult }> {
    await this.projects.getOwned(founder.id, projectId);
    const range: BenchmarkRange = query.range ?? '30d';
    const result = await this.benchmarks.forProjectByStrategy(projectId, range);
    return { data: result };
  }

  /**
   * GET /api/projects/:projectId/benchmarks/cost?range=mtd|7d|30d|90d
   *
   * Per-project LLM cost summary for the cost-meter widget on /projects/analytics.
   * Returns total µUSD spend, draft count, median per-draft cost, and the
   * cache hit ratio — the latter being the Phase-1 primary measurement.
   */
  @Get('cost')
  async costForProject(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query() query: GetBenchmarksQueryDto,
  ): Promise<{ data: CostSummary }> {
    await this.projects.getOwned(founder.id, projectId);
    const range: BenchmarkRange = query.range ?? 'mtd';
    const result = await this.benchmarks.costForProject(projectId, range);
    return { data: result };
  }

  /**
   * GET /api/projects/:projectId/benchmarks/subject-ab?range=mtd|7d|30d|90d
   *
   * Per-variant open-rate summary for the A/B subject-line test feature
   * (Growing+). NULL subject_variant rows are excluded — only true A/B
   * sends count. Used by the Subject A/B panel on /projects/analytics.
   */
  @Get('subject-ab')
  async subjectAbForProject(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query() query: GetBenchmarksQueryDto,
  ): Promise<{ data: SubjectAbSummary }> {
    await this.projects.getOwned(founder.id, projectId);
    const range: BenchmarkRange = query.range ?? '30d';
    const result = await this.benchmarks.subjectAbSummary(projectId, range);
    return { data: result };
  }
}
