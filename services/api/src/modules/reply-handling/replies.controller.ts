/**
 * RepliesController — REST endpoints for the founder-facing replies feed.
 *
 * Route structure:
 *   GET  /api/projects/:projectId/replies           — paginated list, newest first
 *   GET  /api/projects/:projectId/replies/:id       — single reply + draft excerpt
 *
 * Auth:
 *   JwtAuthGuard is applied globally (registered as APP_GUARD in AppModule). All
 *   routes here are JWT-protected by default. No need for per-method @UseGuards().
 *
 * Ownership:
 *   RepliesService asserts founder owns the project before returning data.
 *   Non-owner / missing project → 404.
 *
 * Response envelope:
 *   List: returns { data, meta: { pagination: { total, offset, limit } } } directly.
 *   Detail: returns { data: { reply, draftExcerpt } } — wrapped by EnvelopeInterceptor.
 */

import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { RepliesService } from './replies.service.js';
import { ListRepliesQueryDto } from './dto/list-replies.query.dto.js';

@Controller('projects/:projectId/replies')
export class RepliesController {
  constructor(private readonly repliesService: RepliesService) {}

  @Get()
  async list(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Query() q: ListRepliesQueryDto,
  ) {
    return this.repliesService.listForProject(founder.id, projectId, q);
  }

  @Get(':id')
  async getOne(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.repliesService.getOne(founder.id, projectId, id);
  }
}
