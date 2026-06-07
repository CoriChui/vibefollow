/**
 * StripeConnectionController
 *
 * Founder-facing REST endpoints for connecting and managing a Stripe
 * restricted key for a project.
 *
 * All routes require a valid JWT (enforced by the global APP_GUARD).
 * Ownership is enforced via ProjectsService.getOwned (throws 404 on mismatch).
 *
 * Routes:
 *   POST   /api/projects/:projectId/stripe-connection   — connect key
 *   GET    /api/projects/:projectId/stripe-connection   — connection status
 *   DELETE /api/projects/:projectId/stripe-connection   — disconnect (204)
 */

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
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { ProjectsService } from '../projects/projects.service.js';
import {
  StripeConnectionService,
  type ConnectResult,
  type StripeStatus,
} from './stripe-connection.service.js';
import { ZodValidationPipe } from '../../common/zod/zod-validation.pipe.js';
import { ConnectStripeSchema, type ConnectStripeDto } from './dto/connect-stripe.dto.js';

@Controller('projects/:projectId/stripe-connection')
export class StripeConnectionController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly stripeConnection: StripeConnectionService,
  ) {}

  /**
   * POST /api/projects/:projectId/stripe-connection
   *
   * Validates the key live against Stripe, encrypts it, and stores the
   * connection. Returns { stripeAccountId, status } — never the key.
   */
  @Post()
  async connect(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body(new ZodValidationPipe(ConnectStripeSchema)) dto: ConnectStripeDto,
  ): Promise<{ data: ConnectResult }> {
    await this.projects.getOwned(founder.id, projectId);
    const result = await this.stripeConnection.connect(projectId, dto.restrictedKey);
    return { data: result };
  }

  /**
   * GET /api/projects/:projectId/stripe-connection
   *
   * Returns the public connection status — never the access token.
   */
  @Get()
  async getStatus(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: StripeStatus }> {
    await this.projects.getOwned(founder.id, projectId);
    const status = await this.stripeConnection.getStatus(projectId);
    return { data: status };
  }

  /**
   * DELETE /api/projects/:projectId/stripe-connection
   *
   * Removes the encrypted key and connection row. Returns 204 No Content.
   */
  @Delete()
  @HttpCode(204)
  async disconnect(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<void> {
    await this.projects.getOwned(founder.id, projectId);
    await this.stripeConnection.disconnect(projectId);
  }
}
