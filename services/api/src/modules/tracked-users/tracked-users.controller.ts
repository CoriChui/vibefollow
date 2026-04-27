import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from '../projects/projects.service.js';
import { LifecycleService } from '../lifecycle/lifecycle.service.js';
import type { TrackedUserProfile } from '../lifecycle/lifecycle.types.js';

@Controller('projects/:projectId/tracked-users')
export class TrackedUsersController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly lifecycle: LifecycleService,
  ) {}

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
