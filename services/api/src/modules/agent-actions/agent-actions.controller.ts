import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ChatSurface } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { AgentActionsService, AgentActionListItem } from './agent-actions.service.js';

@Controller('projects/:projectId/agent-actions')
@UseGuards(JwtAuthGuard)
export class AgentActionsController {
  constructor(private readonly agentActionsService: AgentActionsService) {}

  @Get()
  async list(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query('surface') surface?: string,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ): Promise<{ data: { actions: AgentActionListItem[] } }> {
    const actions = await this.agentActionsService.listForProject(projectId, founder.id, {
      surface: surface as ChatSurface | undefined,
      limit,
    });
    return { data: { actions } };
  }
}
