import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { TrackedUser } from '@prisma/client';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from '../projects/projects.service.js';
import { LifecycleService } from '../lifecycle/lifecycle.service.js';
import { TrackedUsersService } from './tracked-users.service.js';
import type { TrackedUserProfile } from '../lifecycle/lifecycle.types.js';
import { ListTrackedUsersQueryDto } from './dto/list-tracked-users.query.dto.js';

@Controller('projects/:projectId/tracked-users')
export class TrackedUsersController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly lifecycle: LifecycleService,
    private readonly trackedUsersService: TrackedUsersService,
  ) {}

  @Get()
  async list(
    @CurrentFounder() founder: { id: string },
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query() query: ListTrackedUsersQueryDto,
  ): Promise<{
    data: TrackedUser[];
    meta: { pagination: { total: number; offset: number; limit: number } };
  }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const { data, total } = await this.trackedUsersService.listForProject(projectId, {
      lifecycleStage: query.lifecycleStage,
      audienceId: query.audienceId,
      offset: query.offset,
      limit: query.limit,
      search: query.search,
    });
    return {
      data,
      meta: {
        pagination: {
          total,
          offset: query.offset,
          limit: query.limit,
        },
      },
    };
  }

  @Get(':id/profile')
  async profile(
    @CurrentFounder() founder: { id: string },
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('id', ParseUUIDPipe) trackedUserId: string,
  ): Promise<{ data: TrackedUserProfile }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const profile = await this.lifecycle.buildProfile(projectId, trackedUserId);
    return { data: profile };
  }
}
