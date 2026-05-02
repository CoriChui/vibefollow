import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { ApiKey, Project } from '@prisma/client';
import type { Request } from 'express';
import {
  BatchEventCreateDto as BatchEventCreateSchema,
  EventCreateDto as EventCreateSchema,
  TrackedUserUpsertDto as TrackedUserUpsertSchema,
  type BatchEventCreateDto,
  type EventCreateDto,
  type TrackedUserUpsertDto,
} from '@ai-revenue-manager/shared';
import { Public } from '../auth/decorators/public.decorator.js';
import { RateLimitGuard } from '../../common/rate-limit/rate-limit.guard.js';
import { ZodValidationPipe } from '../../common/zod/zod-validation.pipe.js';
import { ApiKeyGuard } from './guards/api-key.guard.js';
import { IngestService } from './ingest.service.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';

@Controller('v1')
@UseGuards(ApiKeyGuard, RateLimitGuard)
@Public()
export class IngestController {
  constructor(private readonly ingest: IngestService) {}

  @Post('users')
  @HttpCode(202)
  async users(
    @Req() req: Request & { project: Project; apiKey: ApiKey },
    @Body(new ZodValidationPipe(TrackedUserUpsertSchema)) body: TrackedUserUpsertDto,
  ): Promise<{ data: { accepted: boolean } }> {
    await this.ingest.enqueueUserUpsert(req.project.id, body);
    return { data: { accepted: true } };
  }

  @Post('events')
  @HttpCode(202)
  async events(
    @Req() req: Request & { project: Project; apiKey: ApiKey },
    @Body(new ZodValidationPipe(EventCreateSchema)) body: EventCreateDto,
  ): Promise<{ data: { accepted: boolean } }> {
    const ip = req.ip ?? null;
    await this.ingest.enqueueEvent(req.project.id, ip, body);
    return { data: { accepted: true } };
  }

  @Post('events/batch')
  @HttpCode(202)
  async eventsBatch(
    @Req() req: Request & { project: Project; apiKey: ApiKey },
    @Body(new ZodValidationPipe(BatchEventCreateSchema)) body: BatchEventCreateDto,
  ): Promise<{ data: { accepted: boolean } }> {
    const ip = req.ip ?? null;
    await this.ingest.enqueueBatch(req.project.id, ip, body);
    return { data: { accepted: true } };
  }
}

export interface RecentEventRow {
  id: string;
  name: string;
  properties: Record<string, unknown>;
  receivedAt: string;
  userId: string;
  matchStatus: 'standard' | 'near-miss' | 'custom';
  nearMissTo?: string;
}

/**
 * OnboardingRecentEventsController
 *
 * GET /api/projects/:projectId/onboarding/recent-events?limit=20
 *
 * Returns the last N raw events for a project, ordered by received_at DESC.
 * Computes matchStatus per event:
 *   - "standard"  — exact match against STANDARD_EVENT_NAMES
 *   - "near-miss" — Levenshtein distance ≤ 2 to any standard name (not exact)
 *   - "custom"    — everything else
 */
@Controller('projects/:projectId/onboarding')
export class OnboardingRecentEventsController {
  constructor(
    private readonly ingest: IngestService,
    private readonly projects: ProjectsService,
  ) {}

  @Get('recent-events')
  async recentEvents(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query('limit') limitRaw?: string,
  ): Promise<{ data: { events: RecentEventRow[] } }> {
    await this.projects.getOwned(founder.id, projectId);
    const limit = Math.min(Math.max(parseInt(limitRaw ?? '20', 10) || 20, 1), 100);
    const events = await this.ingest.listRecentEvents(projectId, limit);
    return { data: { events } };
  }
}
