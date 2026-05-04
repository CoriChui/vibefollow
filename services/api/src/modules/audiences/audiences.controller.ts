/**
 * AudiencesController
 *
 * REST surface for Audience CRUD.
 * All routes are JWT-protected via the global APP_GUARD.
 * Ownership is enforced inside AudiencesService via ProjectsService.getOwned.
 *
 * Routes:
 *   GET    /api/projects/:projectId/audiences              → list
 *   POST   /api/projects/:projectId/audiences              → create
 *   DELETE /api/projects/:projectId/audiences/:audienceId  → delete
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { Audience } from '@prisma/client';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { AudiencesService } from './audiences.service.js';
import { SaveAudienceDto } from './dto/save-audience.dto.js';

@Controller('projects/:projectId/audiences')
export class AudiencesController {
  constructor(private readonly audiencesService: AudiencesService) {}

  /**
   * GET /api/projects/:projectId/audiences
   *
   * Returns all audiences for the project ordered by createdAt desc.
   */
  @Get()
  async list(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: Audience[] }> {
    const audiences = await this.audiencesService.list({ projectId, founderId: founder.id });
    return { data: audiences };
  }

  /**
   * POST /api/projects/:projectId/audiences
   *
   * Creates a new audience. Validates + compiles the predicate DSL.
   * Returns 422 with code=predicate_invalid on Zod parse failure.
   * Returns 422 with code=predicate_no_index if no indexed field referenced.
   */
  @Post()
  async create(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: SaveAudienceDto,
  ): Promise<{ data: Audience }> {
    const audience = await this.audiencesService.create({
      projectId,
      founderId: founder.id,
      name: dto.name,
      predicateJson: dto.predicateJson,
    });
    return { data: audience };
  }

  /**
   * DELETE /api/projects/:projectId/audiences/:audienceId
   *
   * Deletes the audience.
   * Returns 409 with code=in_use if an enabled TriggerRuleConfig references it.
   */
  @Delete(':audienceId')
  @HttpCode(204)
  async delete(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('audienceId', ParseUUIDPipe) audienceId: string,
  ): Promise<void> {
    await this.audiencesService.delete({ projectId, founderId: founder.id, audienceId });
  }
}
