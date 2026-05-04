/**
 * backfill.ts — re-exports the backfillAll helper surface from BrandProfileService.
 *
 * The full backfill logic lives in BrandProfileService.backfillAll() because it
 * needs the BullMQ queue and PrismaService injected via NestJS DI. This file
 * exists as the plan-specified file boundary and re-exports the return type for
 * use by the CLI script and tests.
 */

export type BackfillResult = { enqueued: number; skipped: number };
