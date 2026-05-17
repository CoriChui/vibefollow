/**
 * WebhooksController
 *
 * REST surface for customer-configured outbound webhooks. All routes are
 * JWT-protected via the global APP_GUARD and scoped by `:projectId`. Each
 * handler accepts `@CurrentFounder()` and forwards `founder.id` to the
 * service — the cross-tenant static guard (`cross-tenant-coverage.spec.ts`)
 * requires this for every `:projectId`-scoped controller method.
 *
 * Routes:
 *   GET    /api/projects/:projectId/webhook-endpoints                                         → list
 *   POST   /api/projects/:projectId/webhook-endpoints                                         → create (one-time secret)
 *   PATCH  /api/projects/:projectId/webhook-endpoints/:endpointId                             → update
 *   DELETE /api/projects/:projectId/webhook-endpoints/:endpointId                             → delete (204)
 *   GET    /api/projects/:projectId/webhook-endpoints/:endpointId/deliveries                  → paginated list
 *   POST   /api/projects/:projectId/webhook-endpoints/:endpointId/deliveries/:deliveryId/redeliver → 202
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
  Query,
} from '@nestjs/common';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import {
  WebhookEndpointService,
  WebhookEndpointPublic,
  WebhookEndpointWithSecret,
} from './webhook-endpoint.service.js';
import { CreateWebhookDto } from './dto/create-webhook.dto.js';
import { UpdateWebhookDto } from './dto/update-webhook.dto.js';
import { ListDeliveriesQueryDto } from './dto/list-deliveries.query.dto.js';

@Controller('projects/:projectId/webhook-endpoints')
export class WebhooksController {
  constructor(private readonly webhookEndpoints: WebhookEndpointService) {}

  /**
   * GET /api/projects/:projectId/webhook-endpoints
   * Returns every endpoint for the project. Signing-secret bytes are stripped.
   */
  @Get()
  async list(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{ data: WebhookEndpointPublic[] }> {
    const rows = await this.webhookEndpoints.list(founder.id, projectId);
    return { data: rows };
  }

  /**
   * POST /api/projects/:projectId/webhook-endpoints
   *
   * Creates a new endpoint. The response includes a one-time plaintext
   * `signingSecret`. Subsequent GETs will not return it — the customer must
   * capture it from this response.
   */
  @Post()
  async create(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateWebhookDto,
  ): Promise<{ data: WebhookEndpointWithSecret }> {
    const row = await this.webhookEndpoints.create(founder.id, projectId, {
      url: dto.url,
      events: dto.events,
    });
    return { data: row };
  }

  /**
   * PATCH /api/projects/:projectId/webhook-endpoints/:endpointId
   */
  @Patch(':endpointId')
  async update(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('endpointId', ParseUUIDPipe) endpointId: string,
    @Body() dto: UpdateWebhookDto,
  ): Promise<{ data: WebhookEndpointPublic }> {
    const row = await this.webhookEndpoints.update(founder.id, projectId, endpointId, {
      url: dto.url,
      events: dto.events,
      status: dto.status,
    });
    return { data: row };
  }

  /**
   * DELETE /api/projects/:projectId/webhook-endpoints/:endpointId
   * Hard delete — cascading FK removes the endpoint's delivery history.
   */
  @Delete(':endpointId')
  @HttpCode(204)
  async delete(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('endpointId', ParseUUIDPipe) endpointId: string,
  ): Promise<void> {
    await this.webhookEndpoints.delete(founder.id, projectId, endpointId);
  }

  /**
   * GET /api/projects/:projectId/webhook-endpoints/:endpointId/deliveries
   * Cursor-paginated delivery history. Newest first.
   */
  @Get(':endpointId/deliveries')
  async listDeliveries(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('endpointId', ParseUUIDPipe) endpointId: string,
    @Query() query: ListDeliveriesQueryDto,
  ) {
    const { rows, total } = await this.webhookEndpoints.listDeliveries(
      founder.id,
      projectId,
      endpointId,
      { limit: query.limit, before: query.before },
    );
    return {
      data: rows,
      meta: {
        pagination: {
          total,
          limit: query.limit,
          // `offset` is omitted intentionally — cursor pagination via `before`
          // is the only supported scheme. Keeping `limit` + `total` makes the
          // envelope shape consistent with other paginated lists.
        },
      },
    };
  }

  /**
   * POST /api/projects/:projectId/webhook-endpoints/:endpointId/deliveries/:deliveryId/redeliver
   * Re-queues a failed delivery. Only `failed` rows are eligible.
   */
  @Post(':endpointId/deliveries/:deliveryId/redeliver')
  @HttpCode(202)
  async redeliver(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('endpointId', ParseUUIDPipe) endpointId: string,
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
  ): Promise<{ data: { status: string } }> {
    const result = await this.webhookEndpoints.redeliver(
      founder.id,
      projectId,
      endpointId,
      deliveryId,
    );
    return { data: result };
  }
}
