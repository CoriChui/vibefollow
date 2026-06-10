import {
  Body,
  Controller,
  Delete,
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
import { ProjectsService } from './projects.service.js';
import { CreateProjectDto } from './dto/create-project.dto.js';
import { ListProjectsQueryDto } from './dto/list-projects.query.dto.js';
import { UpdateProjectStatusDto } from './dto/update-project-status.dto.js';
import { UpdateProjectDetailsDto } from './dto/update-project-details.dto.js';
import { AdvanceOnboardingDto } from './dto/advance-onboarding.dto.js';
import { BadRequestException } from '@nestjs/common';

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Post()
  @HttpCode(201)
  async create(@CurrentFounder() founder: FounderWithoutPassword, @Body() dto: CreateProjectDto) {
    return { data: await this.projectsService.create(founder.id, dto) };
  }

  @Get('billing-overview')
  async billingOverview(@CurrentFounder() founder: FounderWithoutPassword) {
    return { data: await this.projectsService.billingOverview(founder.id) };
  }

  @Get()
  async list(@CurrentFounder() founder: FounderWithoutPassword, @Query() q: ListProjectsQueryDto) {
    const { rows, total } = await this.projectsService.listForFounder(founder.id, q);
    return {
      data: rows,
      meta: { pagination: { total, offset: q.offset, limit: q.limit } },
    };
  }

  @Get(':id')
  async get(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.projectsService.getOwned(founder.id, id) };
  }

  @Patch(':id')
  async updateStatus(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateProjectStatusDto,
  ) {
    return { data: await this.projectsService.updateStatus(founder.id, id, dto.status) };
  }

  @Delete(':id')
  @HttpCode(200)
  async remove(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.projectsService.delete(founder.id, id) };
  }

  /**
   * GET /api/projects/:id/onboarding-state
   *
   * Single read used by the SPA wizard on every step's mount. Returns
   * the project, the highest completed onboarding step, and the
   * already-persisted step values (productFacts, domain) so the form
   * can hydrate from server state without ever consulting localStorage.
   *
   * Added 2026-05-26 as part of the move from per-device localStorage
   * scratch to server-side onboarding state.
   */
  @Get(':id/onboarding-state')
  async onboardingState(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.projectsService.getOnboardingState(founder.id, id) };
  }

  /**
   * POST /api/projects/:id/onboarding/advance
   *
   * Idempotent: bumps `onboardingCompletedStep` to MAX(current, toStep).
   * Wizard calls this after each step's main write succeeds. Calling
   * with a lower step than the current value is a no-op — onboarding
   * progress never regresses.
   */
  @Post(':id/onboarding/advance')
  async advanceOnboarding(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AdvanceOnboardingDto,
  ) {
    return {
      data: await this.projectsService.advanceOnboarding(founder.id, id, dto.toStep),
    };
  }

  /**
   * PATCH /api/projects/:id/details
   *
   * Founder-editable name + timezone. Kept separate from the status
   * kill-switch so the audit story for "founder paused the project"
   * doesn't get mixed with "founder renamed the project."
   *
   * Added 2026-05-26 to unblock the onboarding step-1 flow: previously
   * once a project existed the name field was hard-locked, with the
   * only fix being a manual Prisma update.
   */
  @Patch(':id/details')
  async updateDetails(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateProjectDetailsDto,
  ) {
    if (
      dto.name === undefined &&
      dto.timezone === undefined &&
      dto.homepageUrl === undefined &&
      dto.assistantName === undefined
    ) {
      throw new BadRequestException({
        errors: [
          {
            code: 'empty_body',
            message:
              'At least one of `name`, `timezone`, `homepageUrl`, or `assistantName` is required.',
          },
        ],
      });
    }
    return {
      data: await this.projectsService.updateDetails(founder.id, id, {
        name: dto.name,
        timezone: dto.timezone,
        homepageUrl: dto.homepageUrl,
        assistantName: dto.assistantName,
      }),
    };
  }
}
