import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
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
  BULK_INGEST_MAX_RECORDS,
  EventCreateDto as EventCreateSchema,
  TrackedUserUpsertDto as TrackedUserUpsertSchema,
  type BatchEventCreateDto,
  type BulkIngestResponseDto,
  type EventCreateDto,
  type TrackedUserUpsertDto,
} from '@ai-revenue-manager/shared';
import { z } from 'zod';
import { Public } from '../auth/decorators/public.decorator.js';
import { RateLimitGuard } from '../../common/rate-limit/rate-limit.guard.js';
import { ZodValidationPipe } from '../../common/zod/zod-validation.pipe.js';
import { ApiKeyGuard } from './guards/api-key.guard.js';
import { IngestService } from './ingest.service.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';

// Loose envelope schemas — declared before the class because Nest's
// decorators (which reference them via `new ZodValidationPipe(...)`)
// evaluate at class-definition time. Per-record validation lives inside
// the handlers so individual bad rows don't fail the whole batch.
const BulkUsersEnvelopeSchema = z.object({
  users: z.array(z.unknown()).min(1).max(BULK_INGEST_MAX_RECORDS),
});
const BulkEventsEnvelopeSchema = z.object({
  events: z.array(z.unknown()).min(1).max(BULK_INGEST_MAX_RECORDS),
});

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

  // ─── Bulk endpoints — backfill path ────────────────────────────────
  //
  // `/v1/users/bulk` and `/v1/events/bulk` take an array of up to
  // BULK_INGEST_MAX_RECORDS (1000) records and return a partial-success
  // envelope. The outer envelope (shape + array cap) is validated by Zod;
  // per-record validation happens inline so a single bad row doesn't
  // reject the whole batch — its index lands in `data.errors` and the
  // rest are enqueued. Backpressure: when the ingest queue is overloaded
  // we return 429 with `Retry-After` so backfill scripts back off
  // automatically.

  @Post('users/bulk')
  @HttpCode(200)
  async usersBulk(
    @Req() req: Request & { project: Project; apiKey: ApiKey },
    @Body(new ZodValidationPipe(BulkUsersEnvelopeSchema))
    body: { users: unknown[] },
  ): Promise<BulkIngestResponseDto> {
    await this.assertQueueCapacity();
    const errors: BulkIngestResponseDto['data']['errors'] = [];
    let accepted = 0;
    for (let i = 0; i < body.users.length; i++) {
      const parsed = TrackedUserUpsertSchema.safeParse(body.users[i]);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        errors.push({
          index: i,
          code: 'validation',
          message: issue.message,
          ...(issue.path.length > 0 ? { field: issue.path.join('.') } : {}),
        });
        continue;
      }
      await this.ingest.enqueueUserUpsert(req.project.id, parsed.data);
      accepted++;
    }
    return {
      data: { accepted, rejected: errors.length, errors },
      meta: { received: body.users.length },
    };
  }

  @Post('events/bulk')
  @HttpCode(200)
  async eventsBulk(
    @Req() req: Request & { project: Project; apiKey: ApiKey },
    @Body(new ZodValidationPipe(BulkEventsEnvelopeSchema))
    body: { events: unknown[] },
  ): Promise<BulkIngestResponseDto> {
    await this.assertQueueCapacity();
    const ip = req.ip ?? null;
    const errors: BulkIngestResponseDto['data']['errors'] = [];
    let accepted = 0;
    for (let i = 0; i < body.events.length; i++) {
      const parsed = EventCreateSchema.safeParse(body.events[i]);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        errors.push({
          index: i,
          code: 'validation',
          message: issue.message,
          ...(issue.path.length > 0 ? { field: issue.path.join('.') } : {}),
        });
        continue;
      }
      await this.ingest.enqueueEvent(req.project.id, ip, parsed.data);
      accepted++;
    }
    return {
      data: { accepted, rejected: errors.length, errors },
      meta: { received: body.events.length },
    };
  }

  /**
   * Returns 429 when the project's ingest queue is already saturated.
   * Backfill scripts should honor Retry-After and try again later.
   */
  private async assertQueueCapacity(): Promise<void> {
    if (await this.ingest.isQueueOverloaded()) {
      throw new HttpException(
        {
          errors: [
            {
              code: 'backfill_queue_full',
              message:
                'The ingest queue is saturated. Retry after the queue drains; consider smaller chunks.',
            },
          ],
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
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

  /**
   * GET /api/projects/:projectId/onboarding/events-summary
   *
   * Aggregated received-events view (one row per distinct event name).
   * Drives the trigger-rules settings page's "Received events" panel —
   * the founder sees which standard events have arrived, which are still
   * pending, plus their custom-event names and any typos the lifecycle
   * classifier flagged as near-misses.
   *
   * Lives alongside `recent-events` rather than under a new controller
   * so the same auth + ownership guard runs for both.
   */
  @Get('events-summary')
  async eventsSummary(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<{
    data: {
      events: Array<{
        name: string;
        count: number;
        lastSeenAt: string;
        matchStatus: 'standard' | 'near-miss' | 'custom';
        nearMissTo?: string;
      }>;
    };
  }> {
    await this.projects.getOwned(founder.id, projectId);
    const events = await this.ingest.summarizeEvents(projectId);
    return { data: { events } };
  }
}
