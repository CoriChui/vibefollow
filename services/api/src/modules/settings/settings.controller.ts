import { Body, Controller, Get, Param, ParseUUIDPipe, Patch } from '@nestjs/common';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from '../projects/projects.service.js';
import { SettingsService, SettingsReadDto } from './settings.service.js';
import { UpdateSettingsDto } from './dto/update-settings.dto.js';

@Controller('projects/:projectId/settings')
export class SettingsController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly settingsService: SettingsService,
  ) {}

  @Get()
  async getSettings(
    @CurrentFounder() founder: { id: string },
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: SettingsReadDto }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const settings = await this.settingsService.getForProject(projectId);
    return { data: settings };
  }

  @Patch()
  async updateSettings(
    @CurrentFounder() founder: { id: string },
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: UpdateSettingsDto,
  ): Promise<{ data: SettingsReadDto }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const settings = await this.settingsService.updateForProject(projectId, dto);
    return { data: settings };
  }
}
