/**
 * DryRunCountService
 *
 * Estimates the audience size for a custom_segment trigger rule predicate
 * without writing to the database.
 *
 * Behaviour:
 *   - Compiles the DSL predicate via compilePredicate().
 *   - Fetches up to 1001 matching TrackedUser IDs.
 *   - If result length > 1000 → audienceSize=1000, more=true.
 *   - Promise.race against a 500ms timeout.
 *     On timeout → audienceSize=-1, more=true, took_ms=500.
 */

import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { compilePredicate } from './dsl/compile-predicate.js';

export interface DryRunResult {
  audienceSize: number;
  more: boolean;
  took_ms: number;
}

const QUERY_TIMEOUT_MS = 500;
const COUNT_CAP = 1000;
const FETCH_LIMIT = COUNT_CAP + 1; // 1001 — stops Postgres scanning beyond CAP

@Injectable()
export class DryRunCountService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Returns an audience-size estimate for the given projectId + DSL predicate.
   *
   * @param projectId - UUID of the project (filters the query to a single tenant).
   * @param dsl - Raw predicate object (validated by PredicateDsl Zod schema).
   * @throws NeedsIndexWarning if the predicate references no indexed field.
   * @throws ZodError if the predicate fails schema validation.
   */
  async dryRunCount(projectId: string, dsl: unknown): Promise<DryRunResult> {
    const start = performance.now();

    // Compile — throws NeedsIndexWarning or ZodError on bad input.
    const compiled = compilePredicate(dsl);

    // Build the where clause, scoped to this project.
    const where = {
      projectId,
      ...(compiled.where.AND ? { AND: compiled.where.AND } : compiled.where),
    };

    // Race against a timeout to enforce the 500ms budget.
    const queryPromise: Promise<{ timeout: false; rows: Array<{ id: string }> }> =
      this.prisma.trackedUser
        .findMany({
          where,
          select: { id: true },
          take: FETCH_LIMIT,
        })
        .then((rows) => ({ timeout: false as const, rows }));

    const timeoutPromise: Promise<{ timeout: true }> = new Promise((resolve) => {
      setTimeout(() => resolve({ timeout: true }), QUERY_TIMEOUT_MS);
    });

    const raceResult = await Promise.race([queryPromise, timeoutPromise]);
    const took_ms = Math.round(performance.now() - start);

    if (raceResult.timeout) {
      return { audienceSize: -1, more: true, took_ms: QUERY_TIMEOUT_MS };
    }

    const count = raceResult.rows.length;
    if (count > COUNT_CAP) {
      return { audienceSize: COUNT_CAP, more: true, took_ms };
    }
    return { audienceSize: count, more: false, took_ms };
  }
}
