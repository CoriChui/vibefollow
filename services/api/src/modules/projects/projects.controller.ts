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
import { ProjectsService } from './projects.service.js';
import { CreateProjectDto } from './dto/create-project.dto.js';
import { ListProjectsQueryDto } from './dto/list-projects.query.dto.js';
import { UpdateProjectStatusDto } from './dto/update-project-status.dto.js';
import { UpdateProjectDetailsDto } from './dto/update-project-details.dto.js';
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
    if (dto.name === undefined && dto.timezone === undefined) {
      throw new BadRequestException({
        errors: [
          {
            code: 'empty_body',
            message: 'At least one of `name` or `timezone` is required.',
          },
        ],
      });
    }
    return {
      data: await this.projectsService.updateDetails(founder.id, id, {
        name: dto.name,
        timezone: dto.timezone,
      }),
    };
  }
}
