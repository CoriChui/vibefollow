/**
 * ImportsService — orchestrates the CSV-import lifecycle.
 *
 * Stages a job goes through:
 *
 *   1. `create()`          — founder uploaded a multipart `file`. We store
 *                            the BYTEA blob, parse the header row + first
 *                            ~10 sample rows, and ask the AI column-mapper
 *                            for a suggested CsvColumnMapping. Status flips
 *                            from `queued` → `parsing` → `mapping_pending`.
 *   2. `getPreview()`      — returns headers + first 10 rows, used by the
 *                            wizard's mapping screen.
 *   3. `confirm()`         — founder approved (and possibly edited) the
 *                            mapping. We enqueue the BullMQ job and the
 *                            ImportCsvProcessor takes over.
 *   4. `cancel()`          — soft-cancel; the processor checks the status
 *                            between chunks and bails out cleanly.
 *
 * The processor itself writes the row counters back to the ImportJob row
 * and stores the per-row error CSV in `ImportJobBlob.errorCsv`.
 */

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { parse } from 'csv-parse/sync';
import { Prisma, ImportJobStatus } from '@prisma/client';
import {
  CSV_IMPORT_LIMITS,
  type CsvColumnMapping,
  type CsvImportConfirmDto,
  type CsvImportJobDto,
  type CsvImportPreviewDto,
  type CsvImportRowErrorDto,
} from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { QueueName } from '../../queues/queue-names.js';
import { CsvColumnMapperService } from './csv-column-mapper.service.js';

const PREVIEW_ROW_COUNT = 10;
/// Hard cap on a single project's concurrent imports — keeps state
/// predictable (one founder, one in-flight import). New attempts return
/// 409 import_in_flight until the previous one completes / cancels.
const MAX_IN_FLIGHT_PER_PROJECT = 1;

@Injectable()
export class ImportsService {
  private readonly logger = new Logger(ImportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => CsvColumnMapperService))
    private readonly mapper: CsvColumnMapperService,
    @InjectQueue(QueueName.CsvImport) private readonly csvQueue: Queue,
  ) {}

  /**
   * Create a new ImportJob from the uploaded multipart file.
   * Returns a `mapping_pending` job with the AI-suggested mapping already
   * computed — the founder reviews and posts back via `confirm()`.
   */
  async create(
    founderId: string,
    projectId: string,
    file: Express.Multer.File,
  ): Promise<CsvImportJobDto> {
    if (!file) {
      throw new BadRequestException({
        errors: [{ code: 'no_file', message: 'No file uploaded.', field: 'file' }],
      });
    }
    if (file.size > CSV_IMPORT_LIMITS.maxFileBytes) {
      throw new BadRequestException({
        errors: [
          {
            code: 'file_too_large',
            message: `File exceeds the ${Math.round(
              CSV_IMPORT_LIMITS.maxFileBytes / (1024 * 1024),
            )}MB limit.`,
            field: 'file',
          },
        ],
      });
    }

    const inFlight = await this.prisma.importJob.count({
      where: {
        projectId,
        status: { in: ['queued', 'parsing', 'mapping_pending', 'importing'] },
      },
    });
    if (inFlight >= MAX_IN_FLIGHT_PER_PROJECT) {
      throw new ConflictException({
        errors: [
          {
            code: 'import_in_flight',
            message:
              'Another import is already in flight for this project. Wait for it to complete or cancel it first.',
          },
        ],
      });
    }

    // Parse headers + preview rows synchronously so the mapping-pending
    // state can ship the AI suggestion immediately. The full row-by-row
    // ingest still happens in the BullMQ worker.
    let parsed: string[][];
    try {
      parsed = parse(file.buffer, {
        bom: true,
        relax_column_count: true,
        trim: true,
        skip_empty_lines: true,
      });
    } catch (err) {
      throw new BadRequestException({
        errors: [
          {
            code: 'parse_failed',
            message: `Could not parse the CSV: ${(err as Error).message}`,
            field: 'file',
          },
        ],
      });
    }
    if (parsed.length === 0) {
      throw new BadRequestException({
        errors: [{ code: 'empty_csv', message: 'The CSV has no rows.', field: 'file' }],
      });
    }
    const detectedHeaders = parsed[0].map((h) => h.trim()).filter((h) => h.length > 0);
    if (detectedHeaders.length === 0) {
      throw new BadRequestException({
        errors: [{ code: 'no_headers', message: 'The first row is empty.', field: 'file' }],
      });
    }
    const sampleRows = parsed.slice(1, 1 + PREVIEW_ROW_COUNT);

    const aiMapping = await this.mapper
      .suggest(detectedHeaders, sampleRows)
      .catch((err: unknown) => {
        // Mapper failure is non-fatal — the wizard falls back to a blank
        // mapping the founder fills in manually. We surface the error in
        // server logs so we can monitor mapper quality / availability.
        this.logger.warn(
          { projectId, err: (err as Error).message },
          'CSV column mapper failed; founder will see a blank mapping',
        );
        return null;
      });

    const job = await this.prisma.$transaction(async (tx) => {
      const created = await tx.importJob.create({
        data: {
          projectId,
          founderId,
          status: ImportJobStatus.mapping_pending,
          filename: file.originalname,
          sizeBytes: file.size,
          detectedHeaders,
          aiMappingJson: aiMapping as unknown as Prisma.InputJsonValue,
        },
      });
      await tx.importJobBlob.create({
        data: {
          importJobId: created.id,
          data: file.buffer,
        },
      });
      return created;
    });

    return this.toDto(job);
  }

  async get(projectId: string, jobId: string): Promise<CsvImportJobDto> {
    const job = await this.prisma.importJob.findFirst({
      where: { id: jobId, projectId },
    });
    if (!job) {
      throw new NotFoundException({
        errors: [{ code: 'import_not_found', message: 'Import job not found.' }],
      });
    }
    return this.toDto(job);
  }

  async list(projectId: string, limit = 20): Promise<CsvImportJobDto[]> {
    const jobs = await this.prisma.importJob.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 100),
    });
    return jobs.map((j) => this.toDto(j));
  }

  /**
   * First 10 rows + headers, derived from the stored blob.
   * Cheap re-parse — we don't cache the parsed rows because the mapping
   * screen is short-lived and the founder will move on to confirm or
   * cancel within seconds.
   */
  async getPreview(projectId: string, jobId: string): Promise<CsvImportPreviewDto> {
    const job = await this.prisma.importJob.findFirst({
      where: { id: jobId, projectId },
      include: { blob: true },
    });
    if (!job || !job.blob) {
      throw new NotFoundException({
        errors: [{ code: 'import_not_found', message: 'Import job or its blob not found.' }],
      });
    }
    const parsed = parse(job.blob.data, {
      bom: true,
      relax_column_count: true,
      trim: true,
      skip_empty_lines: true,
    });
    const headers = parsed[0] ?? [];
    const rows = parsed.slice(1, 1 + PREVIEW_ROW_COUNT).map((row) => {
      const obj: Record<string, string> = {};
      for (let i = 0; i < headers.length; i++) {
        obj[headers[i]] = row[i] ?? '';
      }
      return obj;
    });
    return { headers, rows };
  }

  async confirm(
    projectId: string,
    jobId: string,
    dto: CsvImportConfirmDto,
  ): Promise<CsvImportJobDto> {
    const job = await this.prisma.importJob.findFirst({
      where: { id: jobId, projectId },
    });
    if (!job) {
      throw new NotFoundException({
        errors: [{ code: 'import_not_found', message: 'Import job not found.' }],
      });
    }
    if (job.status !== ImportJobStatus.mapping_pending) {
      throw new BadRequestException({
        errors: [
          {
            code: 'bad_state',
            message: `Cannot confirm a job in status '${job.status}'. Expected 'mapping_pending'.`,
          },
        ],
      });
    }
    if (!dto.columnMapping.email && !dto.columnMapping.external_user_id) {
      throw new BadRequestException({
        errors: [
          {
            code: 'mapping_invalid',
            message:
              'At least one of `email` or `external_user_id` must be mapped — we need a stable identifier per row.',
            field: 'columnMapping',
          },
        ],
      });
    }

    const updated = await this.prisma.importJob.update({
      where: { id: job.id },
      data: {
        status: ImportJobStatus.queued,
        columnMappingJson: dto.columnMapping,
        fireWelcomeEmails: dto.fireWelcomeEmails,
      },
    });
    await this.csvQueue.add(
      'csv-import.run',
      { importJobId: updated.id },
      // The processor itself is the only writer to this job after enqueue,
      // so removeOnComplete=true keeps Redis lean.
      { removeOnComplete: true, removeOnFail: 100 },
    );
    return this.toDto(updated);
  }

  async cancel(projectId: string, jobId: string): Promise<CsvImportJobDto> {
    const job = await this.prisma.importJob.findFirst({
      where: { id: jobId, projectId },
    });
    if (!job) {
      throw new NotFoundException({
        errors: [{ code: 'import_not_found', message: 'Import job not found.' }],
      });
    }
    if (job.status === ImportJobStatus.completed || job.status === ImportJobStatus.failed) {
      throw new BadRequestException({
        errors: [{ code: 'bad_state', message: `Job already in terminal state: ${job.status}.` }],
      });
    }
    const updated = await this.prisma.importJob.update({
      where: { id: job.id },
      data: { status: ImportJobStatus.cancelled, finishedAt: new Date() },
    });
    return this.toDto(updated);
  }

  async getErrors(projectId: string, jobId: string, limit = 100): Promise<CsvImportRowErrorDto[]> {
    const job = await this.prisma.importJob.findFirst({
      where: { id: jobId, projectId },
      select: { id: true },
    });
    if (!job) {
      throw new NotFoundException({
        errors: [{ code: 'import_not_found', message: 'Import job not found.' }],
      });
    }
    const rows = await this.prisma.importRowError.findMany({
      where: { importJobId: job.id },
      orderBy: { rowNumber: 'asc' },
      take: Math.min(limit, 1000),
    });
    return rows.map((r) => ({
      rowNumber: r.rowNumber,
      code: r.code,
      message: r.message,
      field: r.field,
      rawRow: r.rawRow as Record<string, string>,
    }));
  }

  /**
   * Returns the error CSV bytes for download. Throws if the import isn't
   * complete or there are no errored rows.
   */
  async getErrorCsvBytes(
    projectId: string,
    jobId: string,
  ): Promise<{ bytes: Buffer; filename: string }> {
    const job = await this.prisma.importJob.findFirst({
      where: { id: jobId, projectId },
      include: { blob: true },
    });
    if (!job || !job.blob) {
      throw new NotFoundException({
        errors: [{ code: 'import_not_found', message: 'Import job or its blob not found.' }],
      });
    }
    if (!job.blob.errorCsv) {
      throw new NotFoundException({
        errors: [
          {
            code: 'no_error_csv',
            message:
              'No error CSV is available — the import either has no errored rows or has not completed yet.',
          },
        ],
      });
    }
    const base = job.filename.replace(/\.csv$/i, '');
    return {
      bytes: Buffer.from(job.blob.errorCsv),
      filename: `${base}.errors.csv`,
    };
  }

  // ─── Internal helpers ─────────────────────────────────────────────

  private toDto(
    row: Awaited<ReturnType<typeof this.prisma.importJob.findFirst>> & object,
  ): CsvImportJobDto {
    return {
      id: row.id,
      projectId: row.projectId,
      status: row.status,
      filename: row.filename,
      sizeBytes: row.sizeBytes,
      detectedHeaders: row.detectedHeaders,
      aiMapping: row.aiMappingJson as CsvColumnMapping | null,
      columnMapping: row.columnMappingJson as CsvColumnMapping | null,
      fireWelcomeEmails: row.fireWelcomeEmails,
      rowsTotal: row.rowsTotal,
      rowsCreated: row.rowsCreated,
      rowsUpdated: row.rowsUpdated,
      rowsSkipped: row.rowsSkipped,
      rowsErrored: row.rowsErrored,
      startedAt: row.startedAt?.toISOString() ?? null,
      finishedAt: row.finishedAt?.toISOString() ?? null,
      errorMessage: row.errorMessage,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
