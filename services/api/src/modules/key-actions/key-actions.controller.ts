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
import { SuggestKeyActionsService } from './suggest-key-actions.service.js';
import type { SuggestKeyActionsResult } from './suggest-key-actions.service.js';
import { CreateKeyActionDto } from './dto/create-key-action.dto.js';
import { UpdateKeyActionDto } from './dto/update-key-action.dto.js';

@Controller('projects/:projectId/key-actions')
export class KeyActionsController {
  constructor(
    private readonly keyActionsService: KeyActionsService,
    private readonly projectsService: ProjectsService,
    private readonly suggestKeyActionsService: SuggestKeyActionsService,
  ) {}

  /**
   * POST /api/projects/:projectId/onboarding/suggest-key-actions
   * NOTE: The route prefix here is `projects/:projectId/key-actions` but the
   * suggest endpoint is mounted at `projects/:projectId/onboarding/suggest-key-actions`.
   * We therefore use a secondary controller for the onboarding prefix (see below).
   */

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
  ): Promise<{ data: Array<KeyAction & { lastSeenAt: Date | null }> }> {
    await this.projectsService.getOwned(founder.id, projectId);
    // R36: include lastSeenAt so the Settings → Events UI can render
    // Active/Inactive without a second round-trip. Cheap — one extra
    // GROUP BY against the project's events table per list call.
    const keyActions = await this.keyActionsService.listForProjectWithLastSeen(projectId);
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

/**
 * OnboardingSuggestController
 *
 * Hosts POST /api/projects/:projectId/onboarding/suggest-key-actions
 * in the `onboarding` prefix, matching the existing OnboardingImportController layout.
 * Placed in key-actions module to keep all key-action logic co-located.
 */
@Controller('projects/:projectId/onboarding')
export class OnboardingSuggestController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly suggestKeyActionsService: SuggestKeyActionsService,
  ) {}

  @Post('suggest-key-actions')
  @HttpCode(200)
  async suggest(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: SuggestKeyActionsResult }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const result = await this.suggestKeyActionsService.suggestForProject(projectId);
    return { data: result };
  }
}
