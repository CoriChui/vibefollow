import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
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
    const ip = (req.ip ?? null) as string | null;
    await this.ingest.enqueueEvent(req.project.id, ip, body);
    return { data: { accepted: true } };
  }

  @Post('events/batch')
  @HttpCode(202)
  async eventsBatch(
    @Req() req: Request & { project: Project; apiKey: ApiKey },
    @Body(new ZodValidationPipe(BatchEventCreateSchema)) body: BatchEventCreateDto,
  ): Promise<{ data: { accepted: boolean } }> {
    const ip = (req.ip ?? null) as string | null;
    await this.ingest.enqueueBatch(req.project.id, ip, body);
    return { data: { accepted: true } };
  }
}
