/**
 * TriggerRulesController
 *
 * REST endpoints for trigger-rule management (founder-direct; no AgentAction emitted).
 * All routes are JWT-protected via the global APP_GUARD.
 * Ownership enforced by ProjectsService.getOwned.
 *
 * Routes:
 *   GET    /api/projects/:projectId/trigger-rules           → list with cloneHistory
 *   PATCH  /api/projects/:projectId/trigger-rules/:ruleId  → update enabled/priority/name/predicate
 *   DELETE /api/projects/:projectId/trigger-rules/:ruleId  → delete (custom_segment only)
 *   POST   /api/projects/:projectId/trigger-rules/:ruleId/dry-run → run count estimate
 */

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
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { ProjectsService } from '../projects/projects.service.js';
import { TriggerRulesService } from './trigger-rules.service.js';
import { PatchTriggerRuleDto } from './dto/patch-trigger-rule.dto.js';
import type { TriggerRuleListItemDto } from './dto/list-trigger-rules.dto.js';
import type { DryRunResultDto } from './dto/dry-run-trigger-rule.dto.js';

@Controller('projects/:projectId/trigger-rules')
export class TriggerRulesController {
  constructor(
    private readonly triggerRulesService: TriggerRulesService,
    private readonly projectsService: ProjectsService,
  ) {}

  /**
   * GET /api/projects/:projectId/trigger-rules
   *
   * Returns all trigger rules for the project sorted by priority ASC.
   * Each item includes a cloneHistory array.
   */
  @Get()
  async list(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: TriggerRuleListItemDto[] }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const rules = await this.triggerRulesService.list(projectId);
    return { data: rules };
  }

  /**
   * PATCH /api/projects/:projectId/trigger-rules/:ruleId
   *
   * Update enabled/priority/name/predicateJson/templateId.
   * Returns 422 with code standard_rule_predicate_immutable if predicateJson
   * is supplied for a standard (non-custom_segment) rule.
   */
  @Patch(':ruleId')
  async patch(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
    @Body() dto: PatchTriggerRuleDto,
  ): Promise<{ data: TriggerRuleListItemDto }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const updated = await this.triggerRulesService.patch(projectId, ruleId, dto);
    return { data: updated };
  }

  /**
   * DELETE /api/projects/:projectId/trigger-rules/:ruleId
   *
   * Deletes the rule. Returns 422 with code standard_rule_not_deletable for
   * standard (non-custom_segment) rules.
   */
  @Delete(':ruleId')
  @HttpCode(204)
  async delete(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
  ): Promise<void> {
    await this.projectsService.getOwned(founder.id, projectId);
    await this.triggerRulesService.delete(projectId, ruleId);
  }

  /**
   * POST /api/projects/:projectId/trigger-rules/:ruleId/dry-run
   *
   * Runs a dry-run count for the rule's predicate.
   * Updates lastDryRunAt and lastDryRunCount on the row.
   */
  @Post(':ruleId/dry-run')
  @HttpCode(200)
  async dryRun(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
  ): Promise<{ data: DryRunResultDto }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const result = await this.triggerRulesService.dryRun(projectId, ruleId);
    return { data: result };
  }
}
