/**
 * ImportsController — founder-facing CSV import endpoints.
 *
 * Routes (all JWT-authed, scoped to projects the founder owns):
 *
 *   POST   /api/projects/:projectId/imports/csv
 *          Multipart upload (`file`). Creates an ImportJob in
 *          `mapping_pending` with the AI-suggested column mapping.
 *   GET    /api/projects/:projectId/imports
 *          List recent ImportJobs for the project.
 *   GET    /api/projects/:projectId/imports/:jobId
 *          Poll a single job's status + counters.
 *   GET    /api/projects/:projectId/imports/:jobId/preview
 *          Headers + first 10 rows for the mapping screen.
 *   POST   /api/projects/:projectId/imports/:jobId/confirm
 *          Founder-edited mapping + fireWelcomeEmails toggle. Flips
 *          status to `queued` and enqueues the BullMQ worker.
 *   POST   /api/projects/:projectId/imports/:jobId/cancel
 *          Soft-cancel; the worker checks status between chunks.
 *   GET    /api/projects/:projectId/imports/:jobId/errors
 *          Paginated per-row errors for the dashboard UI.
 *   GET    /api/projects/:projectId/imports/:jobId/errors.csv
 *          Download the generated error CSV (after `completed`).
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  CSV_IMPORT_LIMITS,
  CsvImportConfirmDto,
  type CsvImportJobDto,
  type CsvImportPreviewDto,
  type CsvImportRowErrorDto,
} from '@ai-revenue-manager/shared';
import { ZodValidationPipe } from '../../common/zod/zod-validation.pipe.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from '../projects/projects.service.js';
import { ImportsService } from './imports.service.js';

@Controller('projects/:projectId/imports')
export class ImportsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly imports: ImportsService,
  ) {}

  @Post('csv')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: CSV_IMPORT_LIMITS.maxFileBytes } }),
  )
  async upload(
    @CurrentFounder() founder: { id: string },
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ data: CsvImportJobDto }> {
    await this.projects.getOwned(founder.id, projectId);
    const job = await this.imports.create(founder.id, projectId, file as Express.Multer.File);
    return { data: job };
  }

  @Get()
  async list(
    @CurrentFounder() founder: { id: string },
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query('limit') limit?: string,
  ): Promise<{ data: CsvImportJobDto[] }> {
    await this.projects.getOwned(founder.id, projectId);
    const parsedLimit = limit ? Math.min(Math.max(parseInt(limit, 10), 1), 100) : 20;
    const jobs = await this.imports.list(projectId, parsedLimit);
    return { data: jobs };
  }

  @Get(':jobId')
  async get(
    @CurrentFounder() founder: { id: string },
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ): Promise<{ data: CsvImportJobDto }> {
    await this.projects.getOwned(founder.id, projectId);
    const job = await this.imports.get(projectId, jobId);
    return { data: job };
  }

  @Get(':jobId/preview')
  async preview(
    @CurrentFounder() founder: { id: string },
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ): Promise<{ data: CsvImportPreviewDto }> {
    await this.projects.getOwned(founder.id, projectId);
    const preview = await this.imports.getPreview(projectId, jobId);
    return { data: preview };
  }

  @Post(':jobId/confirm')
  async confirm(
    @CurrentFounder() founder: { id: string },
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Body(new ZodValidationPipe(CsvImportConfirmDto)) dto: CsvImportConfirmDto,
  ): Promise<{ data: CsvImportJobDto }> {
    await this.projects.getOwned(founder.id, projectId);
    const job = await this.imports.confirm(projectId, jobId, dto);
    return { data: job };
  }

  @Post(':jobId/cancel')
  @HttpCode(200)
  async cancel(
    @CurrentFounder() founder: { id: string },
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ): Promise<{ data: CsvImportJobDto }> {
    await this.projects.getOwned(founder.id, projectId);
    const job = await this.imports.cancel(projectId, jobId);
    return { data: job };
  }

  @Get(':jobId/errors')
  async errors(
    @CurrentFounder() founder: { id: string },
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Query('limit') limit?: string,
  ): Promise<{ data: CsvImportRowErrorDto[] }> {
    await this.projects.getOwned(founder.id, projectId);
    const parsedLimit = limit ? Math.min(Math.max(parseInt(limit, 10), 1), 1000) : 100;
    const rows = await this.imports.getErrors(projectId, jobId, parsedLimit);
    return { data: rows };
  }

  @Get(':jobId/errors.csv')
  async errorsCsv(
    @CurrentFounder() founder: { id: string },
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Res() res: Response,
  ): Promise<void> {
    await this.projects.getOwned(founder.id, projectId);
    const { bytes, filename } = await this.imports.getErrorCsvBytes(projectId, jobId);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(bytes);
  }
}
