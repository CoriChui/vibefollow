/**
 * CsvImportProcessor — BullMQ worker that runs a confirmed import to
 * completion.
 *
 * For each row of the founder-confirmed CSV:
 *   1. Apply the column mapping → produce a TrackedUserUpsertDto + a
 *      synthetic EventCreateDto for `user_signed_up`.
 *   2. Validate via the same Zod schemas the public /v1/* endpoints use.
 *   3. Call IngestService.applyUserUpsert (with `welcomeSuppressed: true`
 *      when the founder opted OUT of firing welcome emails — imported
 *      contacts still receive every other lifecycle email) and
 *      IngestService.applyEventCreate (with `fromImport: true` so the
 *      synthetic event doesn't dissolve any suppression flag).
 *   4. On validation/insert failure, record an ImportRowError row so
 *      the founder can see what went wrong and download an error CSV.
 *
 * Cancellation: the founder can POST /cancel mid-import; the processor
 * checks ImportJob.status between row chunks and exits cleanly when it
 * sees `cancelled`. No mid-row teardown — each row's upsert+event pair
 * lives in its own transaction inside IngestService.
 */

import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { parse } from 'csv-parse/sync';
import { ImportJobStatus } from '@prisma/client';
import {
  CSV_IMPORT_LIMITS,
  EventCreateDto,
  TrackedUserUpsertDto,
  type CsvColumnMapping,
} from '@ai-revenue-manager/shared';
import { QueueName } from '../../queues/queue-names.js';
import { PrismaService } from '../../database/prisma.service.js';
import { IngestService } from '../ingest/ingest.service.js';
import { applyMapping, buildErrorCsv } from './csv-row-transform.js';

const CHUNK_SIZE = 250;
/// Reasonable defaults — keep these tight; founders re-import on bad data.
const MAX_ERRORS_RECORDED = 5_000;

type CsvImportJobData = { importJobId: string };

interface RowOutcome {
  rowNumber: number;
  /// 'created' | 'updated' | 'errored' (skipped is reserved for
  /// future deduplication).
  outcome: 'created' | 'updated' | 'errored';
  error?: { code: string; message: string; field: string | null };
}

@Processor(QueueName.CsvImport, { concurrency: 2 })
export class CsvImportProcessor extends WorkerHost {
  private readonly logger = new Logger(CsvImportProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ingest: IngestService,
  ) {
    super();
  }

  async process(job: Job<CsvImportJobData>): Promise<void> {
    if (job.name !== 'csv-import.run') {
      this.logger.warn({ jobName: job.name }, 'unknown job name on CsvImport queue — discarding');
      return;
    }
    const { importJobId } = job.data;
    const row = await this.prisma.importJob.findUnique({
      where: { id: importJobId },
      include: { blob: true },
    });
    if (!row || !row.blob) {
      this.logger.error({ importJobId }, 'import job or blob missing — cannot run');
      return;
    }
    if (row.status !== ImportJobStatus.queued) {
      // The job may have been cancelled before the worker picked it up,
      // or another worker already started. Either way: bail out.
      this.logger.warn(
        { importJobId, status: row.status },
        'import job not in queued state; worker is bailing out',
      );
      return;
    }
    const mapping = row.columnMappingJson as CsvColumnMapping | null;
    if (!mapping) {
      await this.fail(importJobId, 'no_mapping', 'columnMappingJson is missing on a queued job');
      return;
    }

    await this.prisma.importJob.update({
      where: { id: importJobId },
      data: { status: ImportJobStatus.importing, startedAt: new Date() },
    });

    try {
      const parsed: string[][] = parse(row.blob.data, {
        bom: true,
        relax_column_count: true,
        trim: true,
        skip_empty_lines: true,
      });
      const headers = parsed[0] ?? [];
      const dataRows = parsed.slice(1);

      if (dataRows.length > CSV_IMPORT_LIMITS.maxRows) {
        await this.fail(
          importJobId,
          'too_many_rows',
          `Row count ${dataRows.length} exceeds the ${CSV_IMPORT_LIMITS.maxRows} hard cap.`,
        );
        return;
      }

      await this.prisma.importJob.update({
        where: { id: importJobId },
        data: { rowsTotal: dataRows.length },
      });

      // CSV import is a snapshot of an EXISTING user list, not a stream of
      // new signups. fire_welcome_emails=false means "nurture them with
      // lifecycle emails but don't welcome them" — so we set the welcome-only
      // flag and deliberately leave the all-trigger watermark
      // (suppress_triggers_until) untouched. That blanket watermark is for the
      // SDK historical-backfill path only.
      const welcomeSuppressed = !row.fireWelcomeEmails;

      let rowsCreated = 0;
      let rowsUpdated = 0;
      let rowsErrored = 0;
      const outcomes: RowOutcome[] = [];
      const errorsToRecord: Array<{
        rowNumber: number;
        code: string;
        message: string;
        field: string | null;
        rawRow: Record<string, string>;
      }> = [];

      for (let i = 0; i < dataRows.length; i += CHUNK_SIZE) {
        // Cancellation check between chunks. No partial rollback —
        // rows already imported stay; the counters are written below.
        const cancelled = await this.checkCancelled(importJobId);
        if (cancelled) {
          this.logger.log({ importJobId, processedRows: i }, 'import cancelled mid-flight');
          break;
        }
        const chunk = dataRows.slice(i, i + CHUNK_SIZE);
        for (let j = 0; j < chunk.length; j++) {
          const rowNumber = i + j + 1; // 1-indexed (header is row 0)
          const rawRow = this.buildRawRowObj(headers, chunk[j]);
          const outcome = await this.processOneRow(
            row.projectId,
            mapping,
            welcomeSuppressed,
            rowNumber,
            rawRow,
          );
          outcomes.push(outcome);
          if (outcome.outcome === 'created') rowsCreated++;
          else if (outcome.outcome === 'updated') rowsUpdated++;
          else if (outcome.outcome === 'errored') {
            rowsErrored++;
            if (errorsToRecord.length < MAX_ERRORS_RECORDED && outcome.error) {
              errorsToRecord.push({
                rowNumber: outcome.rowNumber,
                code: outcome.error.code,
                message: outcome.error.message,
                field: outcome.error.field,
                rawRow,
              });
            }
          }
        }
      }

      // Bulk-insert ImportRowError rows for the error CSV download.
      if (errorsToRecord.length > 0) {
        await this.prisma.importRowError.createMany({
          data: errorsToRecord.map((e) => ({
            importJobId,
            rowNumber: e.rowNumber,
            code: e.code,
            message: e.message,
            field: e.field,
            rawRow: e.rawRow,
          })),
        });
      }

      const errorCsvBytes =
        errorsToRecord.length > 0 ? buildErrorCsv(headers, errorsToRecord) : null;

      const wasCancelled = await this.checkCancelled(importJobId);
      const finalStatus = wasCancelled ? ImportJobStatus.cancelled : ImportJobStatus.completed;

      await this.prisma.$transaction([
        this.prisma.importJob.update({
          where: { id: importJobId },
          data: {
            status: finalStatus,
            finishedAt: new Date(),
            rowsCreated,
            rowsUpdated,
            rowsErrored,
          },
        }),
        ...(errorCsvBytes
          ? [
              this.prisma.importJobBlob.update({
                where: { importJobId },
                data: { errorCsv: errorCsvBytes },
              }),
            ]
          : []),
      ]);

      this.logger.log(
        {
          importJobId,
          finalStatus,
          rowsTotal: dataRows.length,
          rowsCreated,
          rowsUpdated,
          rowsErrored,
        },
        'csv import finished',
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown error';
      this.logger.error({ importJobId, err: message }, 'csv import crashed');
      await this.fail(importJobId, 'unhandled_error', message);
    }
  }

  // ─── Per-row processing ───────────────────────────────────────────

  private async processOneRow(
    projectId: string,
    mapping: CsvColumnMapping,
    welcomeSuppressed: boolean,
    rowNumber: number,
    rawRow: Record<string, string>,
  ): Promise<RowOutcome> {
    const mapped = applyMapping(mapping, rawRow);
    if (!mapped) {
      return {
        rowNumber,
        outcome: 'errored',
        error: {
          code: 'missing_identifier',
          message:
            'Row has neither email nor external_user_id mapped to a non-empty value — cannot upsert.',
          field: mapping.external_user_id ?? mapping.email,
        },
      };
    }

    // Build TrackedUserUpsertDto and validate.
    const userParse = TrackedUserUpsertDto.safeParse(mapped.user);
    if (!userParse.success) {
      const issue = userParse.error.issues[0];
      return {
        rowNumber,
        outcome: 'errored',
        error: {
          code: 'validation',
          message: issue.message,
          field: issue.path.join('.') || null,
        },
      };
    }

    // Build the synthetic user_signed_up event.
    const eventParse = EventCreateDto.safeParse(mapped.event);
    if (!eventParse.success) {
      const issue = eventParse.error.issues[0];
      return {
        rowNumber,
        outcome: 'errored',
        error: {
          code: 'validation',
          message: issue.message,
          field: issue.path.join('.') || null,
        },
      };
    }

    try {
      const result = await this.ingest.applyUserUpsert(projectId, userParse.data, {
        welcomeSuppressed,
      });
      const occurredAtIso = this.ingest.normalizeOccurredAt(eventParse.data.timestamp);
      await this.ingest.applyEventCreate(projectId, null, eventParse.data, occurredAtIso, {
        fromImport: true,
      });
      return { rowNumber, outcome: result.created ? 'created' : 'updated' };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        rowNumber,
        outcome: 'errored',
        error: { code: 'ingest_failed', message: message.slice(0, 380), field: null },
      };
    }
  }

  // ─── Helpers ──────────────────────────────────────────────────────

  private async checkCancelled(importJobId: string): Promise<boolean> {
    const row = await this.prisma.importJob.findUnique({
      where: { id: importJobId },
      select: { status: true },
    });
    return row?.status === ImportJobStatus.cancelled;
  }

  private async fail(importJobId: string, code: string, message: string): Promise<void> {
    await this.prisma.importJob.update({
      where: { id: importJobId },
      data: {
        status: ImportJobStatus.failed,
        finishedAt: new Date(),
        errorMessage: `[${code}] ${message}`,
      },
    });
  }

  private buildRawRowObj(
    headers: readonly string[],
    row: readonly string[],
  ): Record<string, string> {
    const obj: Record<string, string> = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = row[i] ?? '';
    }
    return obj;
  }
}
