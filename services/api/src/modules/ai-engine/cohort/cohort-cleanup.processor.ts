/**
 * CohortCleanupProcessor — Phase 4b of the cohort plan.
 *
 * Runs nightly at 03:00 UTC. Deletes `cohort_drafts` rows that satisfy BOTH:
 *   1. `expires_at` is more than 30 days in the past (cache long-expired).
 *   2. No `drafts` row created in the last 30 days references the cohort_draft
 *      (so live audit reconstruction never depends on the row being present).
 *
 * The 30-day grace beyond expiry gives operators a window to inspect why a
 * particular send happened. Audit durability past that window is handled by
 * Phase-4a's denormalization (cohort prompt/retrievals/reasoning/confidence
 * are copied into email_send_logs at send time), so removing the cohort_draft
 * row no longer destroys provenance.
 *
 * Pairs with `Draft.cohort_draft_id`'s `ON DELETE RESTRICT` FK: Postgres will
 * reject the DELETE if ANY draft still references the row. The pre-filter in
 * SQL (the NOT EXISTS check) is the soft-guard; the FK is the hard-guard.
 */

import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { QueueName } from '../../../queues/queue-names.js';
import { PrismaService } from '../../../database/prisma.service.js';

export const COHORT_CLEANUP_JOB_NAME = 'cohort-cleanup-daily';

@Processor(QueueName.CohortCleanup, { concurrency: 1 })
export class CohortCleanupProcessor extends WorkerHost {
  private readonly logger = new Logger(CohortCleanupProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async process(job: Job): Promise<{ deleted: number; skipped: number }> {
    if (job.name !== COHORT_CLEANUP_JOB_NAME) {
      this.logger.warn({ jobName: job.name }, 'Unknown job type — discarding');
      return { deleted: 0, skipped: 0 };
    }

    // Strict SQL: delete only rows where (a) the cache TTL elapsed >30d ago
    // AND (b) no draft from the last 30 days still references the row. The
    // FK is RESTRICT so Postgres would also block the DELETE on dangling refs;
    // checking it in SQL just gives us an accurate count without hitting the
    // FK error path.
    //
    // Note: this is a raw DELETE … RETURNING because Prisma's deleteMany doesn't
    // accept correlated-subquery WHERE clauses out of the box.
    const deletedRows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      DELETE FROM cohort_drafts
      WHERE expires_at < (NOW() - INTERVAL '30 days')
        AND NOT EXISTS (
          SELECT 1 FROM drafts
          WHERE drafts.cohort_draft_id = cohort_drafts.id
            AND drafts.created_at > (NOW() - INTERVAL '30 days')
        )
      RETURNING id
    `;

    // Count rows that WOULD have been eligible by TTL but were skipped due
    // to a recent referencing draft — useful for operator dashboards.
    const skippedResult = await this.prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count FROM cohort_drafts
      WHERE expires_at < (NOW() - INTERVAL '30 days')
        AND EXISTS (
          SELECT 1 FROM drafts
          WHERE drafts.cohort_draft_id = cohort_drafts.id
            AND drafts.created_at > (NOW() - INTERVAL '30 days')
        )
    `;
    const skipped = Number(skippedResult[0]?.count ?? 0);

    this.logger.log({ deleted: deletedRows.length, skipped }, 'cohort-cleanup tick completed');
    return { deleted: deletedRows.length, skipped };
  }
}
