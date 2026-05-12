/**
 * CohortActionsController — REST surface for bulk cohort review actions.
 *
 * Routes:
 *   POST  /api/projects/:projectId/cohort-drafts/:id/approve   bulk approve
 *   POST  /api/projects/:projectId/cohort-drafts/:id/skip      bulk skip
 *   POST  /api/projects/:projectId/cohort-drafts/:id/postpone  bulk postpone
 *   PATCH /api/projects/:projectId/cohort-drafts/:id           edit + re-render
 *   GET   /api/projects/:projectId/cohort-drafts/:id/stats     aggregated stats
 *
 * Ownership is asserted inside CohortActionsService against the founder's
 * ownership of the cohort's parent Project. The `:projectId` path param is
 * present for URL clarity but the service uses the cohort's project_id
 * (joined through Project.founderId) as the source of truth.
 */

import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { CohortActionsService } from './cohort-actions.service.js';
import { PostponeDraftDto } from './dto/postpone-draft.dto.js';
import { EditCohortDto } from './dto/edit-cohort.dto.js';

@Controller('projects/:projectId/cohort-drafts')
export class CohortActionsController {
  constructor(private readonly cohortActions: CohortActionsService) {}

  @Post(':id/approve')
  @HttpCode(200)
  async approve(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) _projectId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.cohortActions.approveCohort(founder.id, id) };
  }

  @Post(':id/skip')
  @HttpCode(200)
  async skip(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) _projectId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.cohortActions.skipCohort(founder.id, id) };
  }

  @Post(':id/send-now')
  @HttpCode(200)
  async sendNow(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) _projectId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.cohortActions.sendCohortNow(founder.id, id) };
  }

  @Post(':id/postpone')
  @HttpCode(200)
  async postpone(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) _projectId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PostponeDraftDto,
  ) {
    return { data: await this.cohortActions.postponeCohort(founder.id, id, dto.hours) };
  }

  @Patch(':id')
  async edit(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) _projectId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: EditCohortDto,
  ) {
    return { data: await this.cohortActions.editCohort(founder.id, id, dto) };
  }

  @Get(':id/stats')
  async stats(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) _projectId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.cohortActions.stats(founder.id, id) };
  }
}
