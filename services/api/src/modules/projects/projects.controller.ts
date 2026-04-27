import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from './projects.service.js';
import { CreateProjectDto } from './dto/create-project.dto.js';
import { ListProjectsQueryDto } from './dto/list-projects.query.dto.js';

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Post()
  @HttpCode(201)
  async create(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Body() dto: CreateProjectDto,
  ) {
    return { data: await this.projectsService.create(founder.id, dto) };
  }

  @Get()
  async list(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Query() q: ListProjectsQueryDto,
  ) {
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
}
