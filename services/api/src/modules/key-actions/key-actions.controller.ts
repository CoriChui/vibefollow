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
} from '@nestjs/common';
import { KeyAction } from '@prisma/client';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from '../projects/projects.service.js';
import { KeyActionsService } from './key-actions.service.js';
import { CreateKeyActionDto } from './dto/create-key-action.dto.js';
import { UpdateKeyActionDto } from './dto/update-key-action.dto.js';

@Controller('projects/:projectId/key-actions')
export class KeyActionsController {
  constructor(
    private readonly keyActionsService: KeyActionsService,
    private readonly projectsService: ProjectsService,
  ) {}

  @Post()
  @HttpCode(201)
  async create(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateKeyActionDto,
  ): Promise<{ data: KeyAction }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const keyAction = await this.keyActionsService.create(projectId, dto);
    return { data: keyAction };
  }

  @Get()
  async list(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: KeyAction[] }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const keyActions = await this.keyActionsService.listForProject(projectId);
    return { data: keyActions };
  }

  @Get(':id')
  async getOne(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ data: KeyAction }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const keyAction = await this.keyActionsService.get(projectId, id);
    return { data: keyAction };
  }

  @Patch(':id')
  async update(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateKeyActionDto,
  ): Promise<{ data: KeyAction }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const keyAction = await this.keyActionsService.update(projectId, id, dto);
    return { data: keyAction };
  }

  @Delete(':id')
  @HttpCode(204)
  async delete(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.projectsService.getOwned(founder.id, projectId);
    await this.keyActionsService.delete(projectId, id);
  }
}
