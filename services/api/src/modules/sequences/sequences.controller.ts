/**
 * SequencesController
 *
 * REST surface for Sequence CRUD + lifecycle + enrollment.
 * All routes are JWT-protected via the global APP_GUARD.
 *
 * Routes:
 *   GET    /api/projects/:projectId/sequences                              → list
 *   GET    /api/projects/:projectId/sequences/:sequenceId                  → detail
 *   POST   /api/projects/:projectId/sequences                              → create
 *   POST   /api/projects/:projectId/sequences/:sequenceId/activate         → activate
 *   POST   /api/projects/:projectId/sequences/:sequenceId/pause            → pause
 *   POST   /api/projects/:projectId/sequences/:sequenceId/resume           → resume
 *   POST   /api/projects/:projectId/sequences/:sequenceId/enroll           → enroll/re-enroll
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
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { ProjectsService } from '../projects/projects.service.js';
import { SequencesService, SequenceDetail, SequenceWithSteps } from './sequences.service.js';
import { SequenceEnrollmentService, EnrollResult } from './sequence-enrollment.service.js';
import { CreateSequenceDto } from './dto/create-sequence.dto.js';
import { EnrollDto } from './dto/enroll.dto.js';

@Controller('projects/:projectId/sequences')
export class SequencesController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly sequencesService: SequencesService,
    private readonly enrollmentService: SequenceEnrollmentService,
  ) {}

  /**
   * GET /api/projects/:projectId/sequences
   */
  @Get()
  async list(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    await this.projectsService.getOwned(founder.id, projectId);
    const sequences = await this.sequencesService.list(projectId);
    return { data: sequences };
  }

  /**
   * GET /api/projects/:projectId/sequences/:sequenceId
   */
  @Get(':sequenceId')
  async getDetail(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('sequenceId', ParseUUIDPipe) sequenceId: string,
  ): Promise<{ data: SequenceDetail }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const detail = await this.sequencesService.getDetail(projectId, sequenceId);
    return { data: detail };
  }

  /**
   * POST /api/projects/:projectId/sequences
   */
  @Post()
  async create(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateSequenceDto,
  ): Promise<{ data: SequenceWithSteps }> {
    const sequence = await this.sequencesService.create({
      projectId,
      founderId: founder.id,
      name: dto.name,
      audienceId: dto.audienceId,
      triggerRuleConfigId: dto.triggerRuleConfigId,
      steps: dto.steps,
    });
    return { data: sequence };
  }

  /**
   * DELETE /api/projects/:projectId/sequences/:sequenceId
   *
   * Detaches the sequence from its trigger rule (if any) and removes the
   * sequence + all of its steps and enrolments. Used by the dashboard's
   * "Revert to single-shot" action. Idempotent — returns 204 even if the
   * sequence has already been deleted.
   */
  @Delete(':sequenceId')
  @HttpCode(204)
  async delete(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('sequenceId', ParseUUIDPipe) sequenceId: string,
  ): Promise<void> {
    await this.sequencesService.delete(projectId, founder.id, sequenceId);
  }

  /**
   * POST /api/projects/:projectId/sequences/:sequenceId/activate
   */
  @Post(':sequenceId/activate')
  @HttpCode(204)
  async activate(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('sequenceId', ParseUUIDPipe) sequenceId: string,
  ): Promise<void> {
    await this.sequencesService.activate(projectId, founder.id, sequenceId);
  }

  /**
   * POST /api/projects/:projectId/sequences/:sequenceId/pause
   */
  @Post(':sequenceId/pause')
  @HttpCode(204)
  async pause(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('sequenceId', ParseUUIDPipe) sequenceId: string,
  ): Promise<void> {
    await this.sequencesService.pause(projectId, founder.id, sequenceId);
  }

  /**
   * POST /api/projects/:projectId/sequences/:sequenceId/resume
   */
  @Post(':sequenceId/resume')
  @HttpCode(204)
  async resume(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('sequenceId', ParseUUIDPipe) sequenceId: string,
  ): Promise<void> {
    await this.sequencesService.resume(projectId, founder.id, sequenceId);
  }

  /**
   * POST /api/projects/:projectId/sequences/:sequenceId/enroll
   * body: { trackedUserId, confirmationToken? }
   *
   * If confirmationToken is provided → re-enroll (terminates prior active enrollment atomically).
   * Without confirmationToken → new enroll (returns already_enrolled if conflict).
   */
  @Post(':sequenceId/enroll')
  async enroll(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('sequenceId', ParseUUIDPipe) sequenceId: string,
    @Body() dto: EnrollDto,
  ): Promise<{ data: EnrollResult }> {
    await this.projectsService.getOwned(founder.id, projectId);
    let result: EnrollResult;

    if (dto.confirmationToken) {
      result = await this.enrollmentService.reEnroll({
        projectId,
        sequenceId,
        trackedUserId: dto.trackedUserId,
        confirmationToken: dto.confirmationToken,
      });
    } else {
      result = await this.enrollmentService.enroll({
        projectId,
        sequenceId,
        trackedUserId: dto.trackedUserId,
      });
    }

    return { data: result };
  }
}
