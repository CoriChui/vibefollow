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
}
