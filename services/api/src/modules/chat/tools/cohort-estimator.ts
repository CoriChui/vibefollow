/**
 * Cohort estimator — counts TrackedUsers matching a filter predicate.
 *
 * Write tools that operate on a cohort (instead of a single user) MUST call
 * assertCohortWithinLimit() before executing the bulk operation. If the count
 * exceeds MAX_BULK_OPERATIONS the operation is rejected with CohortTooLargeError
 * so the agent prompts the founder to narrow the filter instead.
 */

import { DateTime } from 'luxon';
import { LifecycleStage, Prisma } from '@prisma/client';
import type { PrismaService } from '../../../database/prisma.service.js';

export const MAX_BULK_OPERATIONS = 200;

export interface CohortFilter {
  lifecycleStage?: string;
  /** Users whose lastEventAt is older than this many days ago */
  inactiveDays?: number;
}

export class CohortTooLargeError extends Error {
  readonly code = 'cohort_too_large';
  constructor(public readonly count: number) {
    super(`Cohort too large: ${count} (max ${MAX_BULK_OPERATIONS})`);
    this.name = 'CohortTooLargeError';
  }
}

/**
 * Counts tracked users for a project matching the supplied filter.
 * Uses lastEventAt as the activity timestamp (no separate lastActiveAt on TrackedUser).
 */
export async function estimateCohortSize(
  prisma: PrismaService,
  projectId: string,
  filter: CohortFilter,
): Promise<number> {
  const where: Prisma.TrackedUserWhereInput = { projectId };

  if (filter.lifecycleStage) {
    where.lifecycleStage = filter.lifecycleStage as LifecycleStage;
  }

  if (filter.inactiveDays != null) {
    where.lastEventAt = {
      lte: DateTime.utc().minus({ days: filter.inactiveDays }).toJSDate(),
    };
  }

  return prisma.trackedUser.count({ where });
}

/**
 * Counts the cohort and throws CohortTooLargeError if above the limit.
 * Returns the count on success so the caller can include it in the tool result.
 */
export async function assertCohortWithinLimit(
  prisma: PrismaService,
  projectId: string,
  filter: CohortFilter,
): Promise<number> {
  const count = await estimateCohortSize(prisma, projectId, filter);
  if (count > MAX_BULK_OPERATIONS) {
    throw new CohortTooLargeError(count);
  }
  return count;
}
