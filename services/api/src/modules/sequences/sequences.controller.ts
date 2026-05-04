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

import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Sequence } from '@prisma/client';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { SequencesService, SequenceDetail, SequenceWithSteps } from './sequences.service.js';
import { SequenceEnrollmentService, EnrollResult } from './sequence-enrollment.service.js';
import { CreateSequenceDto } from './dto/create-sequence.dto.js';
import { EnrollDto } from './dto/enroll.dto.js';

@Controller('projects/:projectId/sequences')
export class SequencesController {
  constructor(
    private readonly sequencesService: SequencesService,
    private readonly enrollmentService: SequenceEnrollmentService,
  ) {}

  /**
   * GET /api/projects/:projectId/sequences
   */
  @Get()
  async list(@Param('projectId', ParseUUIDPipe) projectId: string): Promise<{ data: Sequence[] }> {
    const sequences = await this.sequencesService.list(projectId);
    return { data: sequences };
  }

  /**
   * GET /api/projects/:projectId/sequences/:sequenceId
   */
  @Get(':sequenceId')
  async getDetail(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('sequenceId', ParseUUIDPipe) sequenceId: string,
  ): Promise<{ data: SequenceDetail }> {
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
      steps: dto.steps,
    });
    return { data: sequence };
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
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('sequenceId', ParseUUIDPipe) sequenceId: string,
    @Body() dto: EnrollDto,
  ): Promise<{ data: EnrollResult }> {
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
