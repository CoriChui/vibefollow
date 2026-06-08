/**
 * DraftsController — REST endpoints for founder-driven draft queue management.
 *
 * Route structure:
 *   GET  /api/projects/:projectId/drafts      — paginated list (scoped to project)
 *   POST /api/drafts/:id/approve              — transition pending|edited → approved
 *   PATCH /api/drafts/:id                     — edit content; writes DraftEditAudit
 *   POST /api/drafts/:id/postpone             — extend deadline_at via combineQuietHours
 *   POST /api/drafts/:id/skip                 — terminal skip; never sends
 *
 * Design note on the list route:
 *   The list endpoint is scoped to a project (`/projects/:projectId/drafts`). Rather
 *   than adding a second controller in the projects module (which would cross module
 *   boundaries), the path is expressed as a @Get() relative to a separate
 *   `DraftsListController` mounted at `@Controller('projects/:projectId/drafts')`.
 *   This keeps projects and drafts concerns isolated while expressing the URL hierarchy.
 *
 * Auth:
 *   JwtAuthGuard is applied globally (registered as APP_GUARD in AppModule). All
 *   routes here are JWT-protected by default. No need for per-method @UseGuards().
 *
 * Response envelope:
 *   The global ResponseTransformInterceptor wraps non-null returns in `{ data }`.
 *   The list action returns `{ data, meta }` itself to include pagination.
 *   Action routes (approve/edit/postpone/skip) return `{ data: draft }`.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { DraftActionsService } from './drafts.service.js';
import { ListDraftsQueryDto } from './dto/list-drafts.query.dto.js';
import { EditDraftDto } from './dto/edit-draft.dto.js';
import { PostponeDraftDto } from './dto/postpone-draft.dto.js';

// ─── List controller (scoped to a project) ──────────────────────────────────

@Controller('projects/:projectId/drafts')
export class DraftsListController {
  constructor(private readonly draftsService: DraftActionsService) {}

  @Get()
  async list(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Query() q: ListDraftsQueryDto,
  ) {
    return this.draftsService.listForProject(founder.id, projectId, q);
  }

  /**
   * GET /api/projects/:projectId/drafts/counts
   *
   * One row per status with the matching count, all statuses included
   * (zero when nothing matches). Queue page calls this on mount so every
   * tab badge can render its count without paying for a per-tab list
   * round-trip.
   */
  @Get('counts')
  async counts(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ) {
    return { data: await this.draftsService.countsByStatusForProject(founder.id, projectId) };
  }

  /**
   * GET /api/projects/:projectId/drafts/cluster-counts
   *
   * One row per (triggerRule, status) with its count. The queue uses this to
   * label each implicit-cluster card with its true cohort total and to decide
   * when to offer a cohort-wide bulk action (loaded rows < true total).
   */
  @Get('cluster-counts')
  async clusterCounts(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ) {
    return { data: await this.draftsService.clusterCountsForProject(founder.id, projectId) };
  }
}

// ─── Actions controller ──────────────────────────────────────────────────────

@Controller('drafts')
export class DraftsController {
  constructor(private readonly draftsService: DraftActionsService) {}

  @Post(':id/approve')
  @HttpCode(200)
  async approve(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.draftsService.approve(founder.id, id) };
  }

  @Patch(':id')
  async edit(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: EditDraftDto,
  ) {
    return { data: await this.draftsService.edit(founder.id, id, dto) };
  }

  @Post(':id/postpone')
  @HttpCode(200)
  async postpone(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PostponeDraftDto,
  ) {
    return { data: await this.draftsService.postpone(founder.id, id, dto) };
  }

  @Post(':id/skip')
  @HttpCode(200)
  async skip(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.draftsService.skip(founder.id, id) };
  }
}
