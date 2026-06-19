/**
 * ClusterActionsController — REST surface for cohort-wide bulk actions on an
 * implicit cluster, selected by (triggerRule, status) in the request body.
 *
 * Routes:
 *   POST /api/projects/:projectId/drafts/bulk/approve   { triggerRule, status }
 *   POST /api/projects/:projectId/drafts/bulk/skip      { triggerRule, status }
 *   POST /api/projects/:projectId/drafts/bulk/postpone  { triggerRule, status, hours }
 *
 * Ownership is asserted inside ClusterActionsService.
 */

import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ClusterActionsService } from './cluster-actions.service.js';
import { BulkClusterActionDto, BulkClusterPostponeDto } from './dto/bulk-cluster-action.dto.js';

@Controller('projects/:projectId/drafts/bulk')
export class ClusterActionsController {
  constructor(private readonly clusterActions: ClusterActionsService) {}

  @Post('approve')
  @HttpCode(200)
  async approve(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: BulkClusterActionDto,
  ) {
    return { data: await this.clusterActions.approveCluster(founder.id, projectId, dto) };
  }

  @Post('skip')
  @HttpCode(200)
  async skip(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: BulkClusterActionDto,
  ) {
    return { data: await this.clusterActions.skipCluster(founder.id, projectId, dto) };
  }

  @Post('postpone')
  @HttpCode(200)
  async postpone(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: BulkClusterPostponeDto,
  ) {
    return { data: await this.clusterActions.postponeCluster(founder.id, projectId, dto) };
  }

  @Post('send-now')
  @HttpCode(200)
  async sendNow(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: BulkClusterActionDto,
  ) {
    return { data: await this.clusterActions.sendNowCluster(founder.id, projectId, dto) };
  }
}
