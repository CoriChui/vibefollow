import { z } from 'zod';

export const TrackedUserUpsertDto = z.object({
  external_user_id: z.string().min(1),
  email: z.string().email().optional(),
  timezone: z.string().optional(),
  traits: z.record(z.string(), z.unknown()).optional(),
});

export type TrackedUserUpsertDto = z.infer<typeof TrackedUserUpsertDto>;

export const EventCreateDto = z.object({
  external_user_id: z.string().min(1),
  name: z.string().min(1).max(64),
  timestamp: z.string().datetime({ offset: true }).optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
});

export type EventCreateDto = z.infer<typeof EventCreateDto>;

export const BatchEventCreateDto = z.object({
  events: z.array(EventCreateDto).max(100),
});

export type BatchEventCreateDto = z.infer<typeof BatchEventCreateDto>;

// ---------------------------------------------------------------------------
// Bulk endpoints — the technical-founder backfill path. Same shapes as the
// single-record DTOs, wrapped in an array with a 1,000-record cap per call.
// Idempotency is provided by the existing DB-level uniques on TrackedUser
// (project_id + external_user_id) and the events_dedupe_unique partial
// index on Event, so callers can safely retry an entire chunk on a 5xx or
// 429.
// ---------------------------------------------------------------------------

export const BULK_INGEST_MAX_RECORDS = 1000;

export const BulkTrackedUserUpsertDto = z.object({
  users: z.array(TrackedUserUpsertDto).min(1).max(BULK_INGEST_MAX_RECORDS),
});

export type BulkTrackedUserUpsertDto = z.infer<typeof BulkTrackedUserUpsertDto>;

export const BulkEventCreateDto = z.object({
  events: z.array(EventCreateDto).min(1).max(BULK_INGEST_MAX_RECORDS),
});

export type BulkEventCreateDto = z.infer<typeof BulkEventCreateDto>;

/**
 * Partial-success envelope returned by both bulk endpoints. Records that
 * pass per-record validation count towards `accepted`; failures populate
 * `errors` with the original array `index` so callers can correlate.
 * Absence of an entry in `errors` means the record was queued.
 *
 * `meta.received` is the total count of records in the request payload;
 * `accepted + rejected === meta.received` is an invariant.
 */
export const BulkIngestResponseDto = z.object({
  data: z.object({
    accepted: z.number().int().nonnegative(),
    rejected: z.number().int().nonnegative(),
    errors: z.array(
      z.object({
        index: z.number().int().nonnegative(),
        code: z.string(),
        message: z.string(),
        field: z.string().optional(),
      }),
    ),
  }),
  meta: z.object({
    received: z.number().int().nonnegative(),
  }),
});

export type BulkIngestResponseDto = z.infer<typeof BulkIngestResponseDto>;
