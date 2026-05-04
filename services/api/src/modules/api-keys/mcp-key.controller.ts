import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiKeyType } from '@prisma/client';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ProjectsService } from '../projects/projects.service.js';
import { ApiKeyService, ApiKeyListItem, IssuedApiKey, MCP_SCOPES } from './api-key.service.js';
import { IssueMcpKeyDto } from './dto/issue-mcp-key.dto.js';

@Controller('projects/:projectId/mcp-keys')
@UseGuards(JwtAuthGuard)
export class McpKeyController {
  constructor(
    private readonly apiKeyService: ApiKeyService,
    private readonly projectsService: ProjectsService,
  ) {}

  @Post()
  @HttpCode(201)
  async issue(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: IssueMcpKeyDto,
  ): Promise<{ data: IssuedApiKey }> {
    await this.projectsService.getOwned(founder.id, projectId);

    const defaultScopes: string[] = ['drafts:read', 'users:read', 'metrics:read', 'kb:read'];
    const scopes = dto.scopes ?? (defaultScopes as (typeof MCP_SCOPES)[number][]);

    const result = await this.apiKeyService.issue(
      projectId,
      { name: dto.name },
      ApiKeyType.mcp,
      scopes,
    );
    return { data: result };
  }

  @Get()
  async list(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: ApiKeyListItem[] }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const items = await this.apiKeyService.listByType(projectId, ApiKeyType.mcp);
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
