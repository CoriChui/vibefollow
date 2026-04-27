import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from '../projects/projects.service.js';
import { ApiKeyService, ApiKeyListItem, IssuedApiKey } from './api-key.service.js';
import { IssueApiKeyDto } from './dto/issue-api-key.dto.js';

@Controller('projects/:projectId/api-keys')
export class ApiKeyController {
  constructor(
    private readonly apiKeyService: ApiKeyService,
    private readonly projectsService: ProjectsService,
  ) {}

  @Post()
  @HttpCode(201)
  async issue(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: IssueApiKeyDto,
  ): Promise<{ data: IssuedApiKey }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const result = await this.apiKeyService.issue(projectId, dto);
    return { data: result };
  }

  @Get()
  async list(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: ApiKeyListItem[] }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const items = await this.apiKeyService.listForProject(projectId);
    return { data: items };
  }

  @Delete(':id')
  @HttpCode(204)
  async revoke(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('id', ParseUUIDPipe) apiKeyId: string,
  ): Promise<void> {
    await this.projectsService.getOwned(founder.id, projectId);
    await this.apiKeyService.revoke(projectId, apiKeyId);
  }
}
