/**
 * StripeImportController
 *
 * Founder-facing endpoint to initiate a Stripe backfill import.
 *
 * Routes:
 *   POST /api/projects/:projectId/stripe-import/backfill
 *     - Requires an active Stripe connection (400 stripe_not_connected otherwise).
 *     - Idempotency guard: if an ImportJob kind=stripe with status queued|importing
 *       already exists, returns that job's info without creating a duplicate.
 *     - Creates an ImportJob (kind=stripe) and enqueues the StripeImport BullMQ job.
 *     - Returns { data: { jobId, status } }.
 *
 * Status polling and cancellation use the EXISTING generic import endpoints:
 *   GET    /api/projects/:projectId/imports/:jobId
 *   POST   /api/projects/:projectId/imports/:jobId/cancel
 */

import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { ImportJobStatus, ImportJobKind } from '@prisma/client';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { ProjectsService } from '../projects/projects.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { StripeConnectionService } from './stripe-connection.service.js';
import { ZodValidationPipe } from '../../common/zod/zod-validation.pipe.js';
import { StartBackfillSchema, type StartBackfillDto } from './dto/start-backfill.dto.js';
import { QueueName } from '../../queues/queue-names.js';
import { STRIPE_IMPORT_JOB_NAME, type StripeImportJobPayload } from './stripe-import.constants.js';

@Controller('projects/:projectId/stripe-import')
export class StripeImportController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly prisma: PrismaService,
    private readonly stripeConnection: StripeConnectionService,
    @InjectQueue(QueueName.StripeImport) private readonly stripeImportQueue: Queue,
  ) {}

  /**
   * POST /api/projects/:projectId/stripe-import/backfill
   *
   * Starts a Stripe backfill. Creates an ImportJob (kind=stripe) and enqueues
   * the processor. Idempotent: returns the existing job if one is already
   * queued or importing.
   */
  @Post('backfill')
  @HttpCode(202)
  async startBackfill(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body(new ZodValidationPipe(StartBackfillSchema)) dto: StartBackfillDto,
  ): Promise<{ data: { jobId: string; status: string } }> {
    // 1. Ownership guard
    await this.projects.getOwned(founder.id, projectId);

    // 2. Require an active Stripe connection
    const connectionStatus = await this.stripeConnection.getStatus(projectId);
    if (!connectionStatus.connected || connectionStatus.status !== 'active') {
      throw new BadRequestException({
        errors: [
          {
            code: 'stripe_not_connected',
            message:
              'No active Stripe connection found. Connect your Stripe account first via ' +
              'POST /api/projects/:projectId/stripe-connection.',
          },
        ],
      });
    }

    // 3. Idempotency guard — refuse a second enqueue while one is in flight
    const existing = await this.prisma.importJob.findFirst({
      where: {
        projectId,
        kind: ImportJobKind.stripe,
        status: { in: [ImportJobStatus.queued, ImportJobStatus.importing] },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (existing) {
      return { data: { jobId: existing.id, status: existing.status } };
    }

    // 4. Create the ImportJob
    const importJob = await this.prisma.importJob.create({
      data: {
        projectId,
        // founderId is required by the schema — use the current founder
        founderId: founder.id,
        kind: ImportJobKind.stripe,
        filename: 'Stripe backfill',
        sizeBytes: 0,
        status: ImportJobStatus.queued,
        backfillMonths: dto.backfillMonths ?? null,
        // CSV-specific columns: must be non-null per schema — use sentinels
        // (fireWelcomeEmails has a default; detectedHeaders defaults to [])
      },
    });

    // 5. Enqueue the processor
    const jobPayload: StripeImportJobPayload = {
      jobId: importJob.id,
      projectId,
    };

    await this.stripeImportQueue.add(STRIPE_IMPORT_JOB_NAME, jobPayload, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: 100,
      removeOnFail: 100,
    });

    return { data: { jobId: importJob.id, status: importJob.status } };
  }
}
